/**
 * Ensaio da mentoria coletiva na Hotmart (decisão 011). Só leitura.
 *
 * Operador apenas (Shell do Replit, com o banco e os segredos). Consulta o Meet da conta conectada
 * e, se houver credenciais, o módulo "Mentorias Ao Vivo" no Hotmart Club. Não cria cartão, não
 * manda aviso, não cria aula e não envia vídeo.
 *
 *   pnpm --filter @workspace/api-server run hotmart:ensaio            # a segunda mais recente
 *   pnpm --filter @workspace/api-server run hotmart:ensaio 2026-12-14 # uma segunda específica
 */
for (const key of ["INNGEST_EVENT_KEY", "INNGEST_SIGNING_KEY", "INNGEST_DEV", "INNGEST_BASE_URL"]) delete process.env[key];

const { prepareMentoriaHotmart, previousMonday } = await import("../lib/lume-hotmart-mentorias");

const scope = process.env.LUME_ENSAIO_SCOPE?.trim() || "live";
const day = process.argv[2]?.trim() || previousMonday(new Date());
const report = await prepareMentoriaHotmart(scope, day);
console.log(JSON.stringify({ ...report, mentorUserId: report.mentorUserId ? "(conectado)" : null }, null, 2));
process.exit(0);

export {};
