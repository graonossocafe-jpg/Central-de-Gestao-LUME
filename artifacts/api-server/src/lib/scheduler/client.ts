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

export function schedulerConfigured(env: NodeJS.ProcessEnv = process.env) {
  const dev = Boolean(env.INNGEST_DEV?.trim());
  return {
    enabled: dev || Boolean(env.INNGEST_EVENT_KEY?.trim() && env.INNGEST_SIGNING_KEY?.trim()),
    dev,
    eventKey: Boolean(env.INNGEST_EVENT_KEY?.trim()),
    signingKey: Boolean(env.INNGEST_SIGNING_KEY?.trim()),
  };
}
