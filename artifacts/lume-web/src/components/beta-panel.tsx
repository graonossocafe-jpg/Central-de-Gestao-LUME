import type { ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Section } from '@/components/lume-ui';

/**
 * One panel of the Beta screen on its own: if it breaks, only it shows a notice and the rest of the screen stays.
 * The notice carries the technical reason because only the team opens this screen, and a screenshot has to be enough.
 */
export function BetaPanel({ title, path, children }: { title: string; path: string; children: ReactNode }) {
  const qc = useQueryClient();
  return (
    <ErrorBoundary
      FallbackComponent={({ error, resetError }) => (
        <Section title={title}>
          <div role="alert" data-testid="beta-panel-error">
            <p className="text-sm">Este painel não abriu. O resto da tela continua valendo.</p>
            <p className="mt-1 break-words text-[11px] text-muted-foreground">Motivo técnico: {error.message.slice(0, 160)}</p>
            <button
              type="button"
              className="mt-3 min-h-10 rounded-lg border border-border px-3 text-xs font-semibold hover:bg-secondary/60"
              onClick={() => {
                // Forget the answer that broke the panel; otherwise it would break again with the same data.
                qc.removeQueries({ queryKey: [path] });
                resetError();
              }}
            >
              Tentar de novo
            </button>
          </div>
        </Section>
      )}
    >
      {children}
    </ErrorBoundary>
  );
}
