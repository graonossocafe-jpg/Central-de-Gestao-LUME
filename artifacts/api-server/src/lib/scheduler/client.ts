import { Inngest } from "inngest";

/** Só ids e horários vão para o Inngest; nunca nome, texto ou conteúdo. */
export const inngest = new Inngest({ id: "central-lume" });

export const EVENT_DELIVERY_SCHEDULED = "lume/entrega.agendada";
export const EVENT_DELIVERY_CANCELLED = "lume/entrega.cancelada";

export type DeliveryEventData = {
  scope: string;
  key: string;
  scheduledFor: string;
};

/**
 * No ambiente de trabalho do Replit (`.replit.dev`) o agendador fica desligado:
 * ele usa o banco de desenvolvimento, e o Inngest de produção sempre chama a
 * Central publicada. Assim um teste feito ali nunca vira um pedido órfão.
 * O servidor local do Inngest (INNGEST_DEV) continua funcionando para testes.
 */
export function schedulerConfigured(env: NodeJS.ProcessEnv = process.env) {
  const dev = Boolean(env.INNGEST_DEV?.trim());
  const eventKey = Boolean(env.INNGEST_EVENT_KEY?.trim());
  const signingKey = Boolean(env.INNGEST_SIGNING_KEY?.trim());
  const workspace = env.NODE_ENV !== "production" && Boolean(env.REPLIT_DEV_DOMAIN?.trim());
  const disabledReason = dev ? null
    : workspace ? "ambiente_de_trabalho" as const
      : !(eventKey && signingKey) ? "sem_chaves" as const
        : null;
  return { enabled: disabledReason === null, dev, eventKey, signingKey, disabledReason };
}
