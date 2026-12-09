import { useT } from '../game/useT';
import { Button } from './Button';
import { Icon } from './Icon';
import { Modal } from './Modal';

/**
 * Equipo de desarrollo (el cliente autorizó los créditos): solo nombre y LinkedIn.
 * Sin `linkedin` la fila muestra solo el nombre, sin enlace.
 */
const TEAM: readonly { readonly name: string; readonly linkedin?: string }[] = [
  { name: 'Dax Sánchez', linkedin: 'https://www.linkedin.com/in/daxnaim' },
  { name: 'Angel Bernal', linkedin: 'https://www.linkedin.com/in/aanbernal' },
  { name: 'Gibran Rivas', linkedin: 'https://www.linkedin.com/in/gibran-rivas' },
  {
    name: 'Rubén Márquez',
    linkedin: 'https://www.linkedin.com/in/ruben-armando-marquez-medina-b53163431',
  },
];

const ROW =
  'flex min-h-[48px] items-center gap-3 rounded-2xl border-2 border-black bg-white px-3 py-2 text-bark';

export function CreditsModal({ onClose }: { onClose: () => void }) {
  const t = useT();
  return (
    <Modal title={t('credits.title')} onClose={onClose}>
      <p className="text-sm text-bark/70">{t('credits.devs')}</p>
      <ul className="mt-2 grid gap-2">
        {TEAM.map((m) => (
          <li key={m.name}>
            {m.linkedin ? (
              <a href={m.linkedin} target="_blank" rel="noopener noreferrer" className={ROW}>
                <span className="flex-1 font-comic text-lg">{m.name}</span>
                <span className="text-xs font-bold text-[#0a66c2]">LinkedIn</span>
                <Icon name="external" className="h-4 w-4 text-[#0a66c2]" />
              </a>
            ) : (
              <div className={ROW}>
                <span className="flex-1 font-comic text-lg">{m.name}</span>
              </div>
            )}
          </li>
        ))}
      </ul>
      <div className="mt-3 grid">
        <Button onClick={onClose}>{t('credits.close')}</Button>
      </div>
    </Modal>
  );
}
