// RF-02.5: Infraestructura 100% AWS como código (us-east-2 por la SCP de la cuenta, stages dev/prod).
//
//  Web (Firebase Hosting, o CloudFront + S3 con -c hosting=true)
//      │  X-Player-Id (UUID del jugador, sin cuentas)  ·  o JWT de Cognito con -c auth=true
//  API Gateway REST ──(Cognito authorizer opcional)──> Lambda (Node 22, mismo engine) ──> DynamoDB
//
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { CfnOutput, Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import type { StackProps } from 'aws-cdk-lib';
import * as apigw from 'aws-cdk-lib/aws-apigateway';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction, OutputFormat } from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import type { Construct } from 'constructs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export interface SnacHuntersStackProps extends StackProps {
  readonly stage: 'dev' | 'prod';
  /** Orígenes del navegador permitidos por CORS (exactos o con "*"), separados por comas. */
  readonly allowedOrigins: string;
  /** Publicar también la web en S3 + CloudFront (por ahora la sirve Firebase). */
  readonly hosting: boolean;
  /**
   * Cuentas con Cognito. Apagado: no se crea el User Pool y cada navegador se identifica con un
   * UUID aleatorio (X-Player-Id) que valida la Lambda.
   */
  readonly auth: boolean;
}

export class SnacHuntersStack extends Stack {
  constructor(scope: Construct, id: string, props: SnacHuntersStackProps) {
    super(scope, id, props);
    const isProd = props.stage === 'prod';
    const removalPolicy = isProd ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY;

    // --- Datos: partidas validadas y eventos de analítica (single-table) ---
    const table = new dynamodb.Table(this, 'GameTable', {
      partitionKey: { name: 'pk', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'sk', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      deletionProtection: true,
      removalPolicy: RemovalPolicy.RETAIN,
    });

    // --- Auth (opcional): Cognito User Pool ---
    let userPool: cognito.UserPool | undefined;
    let userPoolClient: cognito.UserPoolClient | undefined;
    if (props.auth) {
      userPool = new cognito.UserPool(this, 'Players', {
        selfSignUpEnabled: true,
        signInAliases: { email: true },
        autoVerify: { email: true },
        passwordPolicy: { minLength: 8, requireSymbols: false },
        removalPolicy,
      });
      // Cliente público del navegador: sin secreto, inicio de sesión SRP desde la propia web (sin
      // Hosted UI, así que no hay URLs de callback ni de cierre de sesión)
      userPoolClient = userPool.addClient('WebClient', {
        authFlows: { userSrp: true },
        generateSecret: false,
        preventUserExistenceErrors: true,
      });
    }

    // --- Cómputo: Lambda con el mismo engine que el cliente ---
    const apiFn = new NodejsFunction(this, 'ApiFunction', {
      entry: path.join(ROOT, 'apps/api/src/lambda.ts'),
      handler: 'handler',
      projectRoot: ROOT,
      depsLockFilePath: path.join(ROOT, 'pnpm-lock.yaml'),
      runtime: lambda.Runtime.NODEJS_22_X,
      memorySize: 256,
      timeout: Duration.seconds(10),
      environment: {
        TABLE_NAME: table.tableName,
        STAGE: props.stage,
        ALLOWED_ORIGINS: props.allowedOrigins,
        AUTH_MODE: props.auth ? 'cognito' : 'anonymous',
      },
      logGroup: new logs.LogGroup(this, 'ApiLogs', {
        retention: logs.RetentionDays.ONE_MONTH,
        removalPolicy,
      }),
      bundling: {
        format: OutputFormat.ESM,
        target: 'node22',
        // El SDK v3 ya viene en el runtime de Lambda
        externalModules: ['@aws-sdk/*'],
        banner: "import{createRequire}from'module';const require=createRequire(import.meta.url);",
      },
    });
    // Permisos mínimos: solo las operaciones que usa el adaptador (dynamo-store.ts) y solo esta tabla
    apiFn.addToRolePolicy(
      new iam.PolicyStatement({
        actions: [
          'dynamodb:GetItem',
          'dynamodb:PutItem',
          'dynamodb:Query',
          'dynamodb:BatchWriteItem',
          'dynamodb:Scan',
        ],
        resources: [table.tableArn],
      }),
    );

    // --- API Gateway REST (+ Cognito authorizer si hay cuentas) ---
    const api = new apigw.RestApi(this, 'Api', {
      restApiName: `snac-hunters-${props.stage}`,
      // No tocar la configuración de API Gateway de toda la cuenta (rol de CloudWatch)
      cloudWatchRole: false,
      deployOptions: { stageName: props.stage, throttlingRateLimit: 20, throttlingBurstLimit: 40 },
    });
    const integration = new apigw.LambdaIntegration(apiFn);
    // Sin cuentas, la Lambda rechaza (401) toda ruta privada que no traiga un X-Player-Id válido
    const authed: apigw.MethodOptions = userPool
      ? {
          authorizer: new apigw.CognitoUserPoolsAuthorizer(this, 'Authorizer', {
            cognitoUserPools: [userPool],
          }),
          authorizationType: apigw.AuthorizationType.COGNITO,
        }
      : {};

    // El preflight (OPTIONS) lo responde la Lambda sin autenticación: así CORS usa la misma lista
    // de orígenes (con patrones para los canales de vista previa de Firebase)
    const preflight = (resource: apigw.IResource) => resource.addMethod('OPTIONS', integration);
    const health = api.root.addResource('health');
    health.addMethod('GET', integration);
    const games = api.root.addResource('games');
    games.addMethod('GET', integration, authed);
    games.addMethod('POST', integration, authed);
    const game = games.addResource('{gameId}');
    game.addMethod('GET', integration, authed);
    const actions = game.addResource('actions');
    actions.addMethod('POST', integration, authed);
    const events = api.root.addResource('events');
    events.addMethod('POST', integration, authed);
    const stats = api.root.addResource('stats');
    stats.addMethod('GET', integration, authed);
    [health, games, game, actions, events, stats].forEach(preflight);

    // Los errores que genera API Gateway (p. ej. 401 del authorizer) no pasan por la Lambda; sin
    // estos encabezados el navegador los reporta como error de CORS en lugar de 401. Solo
    // devuelven el origen que pidió (no exponen datos: son respuestas de error).
    const corsHeaders = {
      'Access-Control-Allow-Origin': 'method.request.header.Origin',
      'Access-Control-Allow-Headers': "'Content-Type,Authorization,X-Player-Id'",
      Vary: "'Origin'",
    };
    api.addGatewayResponse('Default4xx', {
      type: apigw.ResponseType.DEFAULT_4XX,
      responseHeaders: corsHeaders,
    });
    api.addGatewayResponse('Default5xx', {
      type: apigw.ResponseType.DEFAULT_5XX,
      responseHeaders: corsHeaders,
    });

    new CfnOutput(this, 'Region', { value: this.region });
    new CfnOutput(this, 'ApiUrl', { value: api.url });
    if (userPool && userPoolClient) {
      new CfnOutput(this, 'UserPoolId', { value: userPool.userPoolId });
      new CfnOutput(this, 'UserPoolClientId', { value: userPoolClient.userPoolClientId });
    }
    new CfnOutput(this, 'TableName', { value: table.tableName });
    new CfnOutput(this, 'ApiLogGroup', { value: apiFn.logGroup.logGroupName });

    if (!props.hosting) return;

    // --- Hosting (opcional): S3 privado + CloudFront (OAC) ---
    const siteBucket = new s3.Bucket(this, 'SiteBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      removalPolicy,
      autoDeleteObjects: !isProd,
    });
    const distribution = new cloudfront.Distribution(this, 'Cdn', {
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(siteBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      },
      defaultRootObject: 'index.html',
      // SPA: cualquier ruta desconocida sirve index.html
      errorResponses: [
        { httpStatus: 403, responseHttpStatus: 200, responsePagePath: '/index.html' },
      ],
    });

    const webDist = path.join(ROOT, 'apps/web/dist');
    if (existsSync(webDist)) {
      new s3deploy.BucketDeployment(this, 'DeployWeb', {
        sources: [s3deploy.Source.asset(webDist)],
        destinationBucket: siteBucket,
        distribution,
      });
    }

    new CfnOutput(this, 'WebUrl', { value: `https://${distribution.distributionDomainName}` });
  }
}
