import assert from "node:assert/strict";
import { test } from "node:test";
import {
  actionFor,
  brDate,
  checkHotmart,
  classifyMeetFile,
  decideRecording,
  findLesson,
  hotmartMentoriasConfig,
  hotmartMentoriasEnabled,
  inboxCardTitle,
  isMonday,
  lessonDescription,
  lessonState,
  noticeBody,
  previousMonday,
  themeFromTitle,
  type HotmartConfig,
  type MeetRecording,
  type MeetSession,
  type MentoriaHotmartReport,
} from "../lib/lume-hotmart-mentorias";
import { buildSchedulerFunctions } from "../lib/scheduler/functions";

// Horários reais do padrão do Meet (segunda 19h30 em São Paulo = 22h30 UTC); nomes inventados.
const DAY = "2026-12-14";
const rec = (name: string, start: string, end: string | null, state = "FILE_GENERATED", file: string | null = `file-${name}`): MeetRecording =>
  ({ name: `conferenceRecords/a/recordings/${name}`, state, startTime: start, endTime: end, driveFileId: file });
const session = (start: string, end: string | null, recordings: MeetRecording[], name = "conferenceRecords/a"): MeetSession =>
  ({ name, startTime: start, endTime: end, recordings });

test("datas: a segunda anterior, em São Paulo, e o formato brasileiro", () => {
  assert.equal(previousMonday(new Date("2026-12-22T11:00:00Z")), "2026-12-21"); // terça 8h
  assert.equal(previousMonday(new Date("2026-12-22T02:30:00Z")), "2026-12-14"); // ainda segunda 23h30 em SP
  assert.equal(previousMonday(new Date("2026-12-27T15:00:00Z")), "2026-12-21"); // domingo
  assert.equal(brDate("2026-12-14"), "14/12/2026");
  assert.equal(isMonday("2026-12-21"), true);
  assert.equal(isMonday("2026-12-22"), false);
});

test("tema: vem do título do evento, sem o prefixo nem o sufixo do Meet", () => {
  assert.equal(themeFromTitle("Mentoria LUME - Foco!"), "Foco!");
  assert.equal(themeFromTitle("Mentoria - TDAH: Rompendo com os ciclos (Renascimento)"), "TDAH: Rompendo com os ciclos (Renascimento)");
  assert.equal(
    themeFromTitle("Mentoria LUME - Aquela crenças que nos trava... - 2026/10/26 19:30 GMT-03:00 - Recording"),
    "Aquela crenças que nos trava...",
  );
  assert.equal(themeFromTitle("Mentoria LUME - White Friday (recurring)"), "White Friday");
  assert.equal(themeFromTitle("Mentoria LUME -"), null);
  assert.equal(themeFromTitle("Mentoria LUME"), null);
  assert.equal(themeFromTitle(null), null);
});

test("arquivos do Meet: só Recording e Recording 2 são vídeo da aula", () => {
  const base = "Mentoria LUME - Tema - 2026/12/14 19:32 GMT-03:00";
  assert.equal(classifyMeetFile(`${base} - Recording`, "video/mp4"), "gravacao");
  assert.equal(classifyMeetFile(`${base} - Recording 2`, "video/mp4"), "gravacao");
  assert.equal(classifyMeetFile(`${base} - Anotações do Gemini`), "anotacoes");
  assert.equal(classifyMeetFile(`${base} - Chat`), "chat");
  assert.equal(classifyMeetFile(`${base} - Chat 2`), "chat");
  assert.equal(classifyMeetFile(`${base} - Participação`), "participacao");
  assert.equal(classifyMeetFile("sala (2026-09-02 15:40 GMT-3) - Transcript"), "transcricao");
  assert.equal(classifyMeetFile(`${base} - Recording`, "text/plain"), "outro");
});

test("pronta: uma gravação completa vira título, descrição e o arquivo do Drive", () => {
  const decision = decideRecording({
    day: DAY,
    sessions: [session("2026-12-14T22:32:00Z", "2026-12-15T00:40:00Z", [rec("r1", "2026-12-14T22:33:00Z", "2026-12-15T00:39:00Z")])],
    eventSummary: "Mentoria - TDAH: Rompendo com os ciclos (Renascimento)",
  });
  assert.equal(decision.status, "pronta");
  if (decision.status !== "pronta") return;
  assert.equal(decision.lessonTitle, "Mentoria LUME — TDAH: Rompendo com os ciclos (Renascimento) — 14/12/2026");
  assert.equal(decision.description, lessonDescription("TDAH: Rompendo com os ciclos (Renascimento)", DAY));
  assert.equal(decision.recording.driveFileId, "file-r1");
  assert.equal(decision.recording.minutes, 126);
});

test("Recording curto + Recording 2 longo: fica o longo, e o trecho é anotado", () => {
  const decision = decideRecording({
    day: DAY,
    sessions: [session("2026-12-14T22:28:00Z", "2026-12-15T00:30:00Z", [
      rec("curto", "2026-12-14T22:29:00Z", "2026-12-14T22:33:00Z"),
      rec("longo", "2026-12-14T22:35:00Z", "2026-12-15T00:29:00Z"),
    ])],
    eventSummary: "Mentoria LUME - Qual vida eu quero viver?",
  });
  assert.equal(decision.status, "pronta");
  if (decision.status !== "pronta") return;
  assert.equal(decision.recording.driveFileId, "file-longo");
  assert.deepEqual(decision.notes, ["Trecho de 4 min ignorado."]);
});

test("impedimentos: nada de publicar um vídeo errado", () => {
  const summary = "Mentoria LUME - Tema";
  const cases: Array<[string, MeetSession[], string | null, string]> = [
    ["sem reunião naquela segunda", [], summary, "sem_reuniao"],
    // A reunião da semana anterior nunca entra no lugar da que faltou.
    ["só reunião antiga", [session("2026-12-07T22:30:00Z", "2026-12-08T00:30:00Z", [rec("velho", "2026-12-07T22:31:00Z", "2026-12-08T00:29:00Z")])], summary, "sem_reuniao"],
    ["reunião sem gravação (como 21/12)", [
      session("2026-12-14T21:51:00Z", "2026-12-14T22:20:00Z", [], "conferenceRecords/x"),
      session("2026-12-14T22:22:00Z", "2026-12-15T00:30:00Z", [], "conferenceRecords/y"),
    ], summary, "sem_gravacao"],
    ["gravação ainda processando", [session("2026-12-14T22:30:00Z", "2026-12-15T00:30:00Z", [rec("p", "2026-12-14T22:31:00Z", "2026-12-15T00:29:00Z", "ENDED")])], summary, "processando"],
    ["só trechos curtos", [session("2026-12-14T22:30:00Z", "2026-12-15T00:30:00Z", [rec("c", "2026-12-14T22:31:00Z", "2026-12-14T22:40:00Z")])], summary, "incompleta"],
    ["gravação cobre pouco da reunião", [session("2026-12-14T22:30:00Z", "2026-12-15T00:30:00Z", [rec("m", "2026-12-14T23:50:00Z", "2026-12-15T00:29:00Z")])], summary, "incompleta"],
    ["duas gravações longas", [session("2026-12-14T22:30:00Z", "2026-12-15T01:30:00Z", [
      rec("a", "2026-12-14T22:31:00Z", "2026-12-14T23:40:00Z"), rec("b", "2026-12-14T23:45:00Z", "2026-12-15T01:29:00Z"),
    ])], summary, "duas_gravacoes"],
    ["evento sem tema", [session("2026-12-14T22:30:00Z", "2026-12-15T00:30:00Z", [rec("t", "2026-12-14T22:31:00Z", "2026-12-15T00:29:00Z")])], "Mentoria LUME -", "tema_vazio"],
  ];
  for (const [label, sessions, eventSummary, reason] of cases) {
    const decision = decideRecording({ day: DAY, sessions, eventSummary });
    assert.equal(decision.status, "impedida", label);
    if (decision.status === "impedida") assert.equal(decision.reason, reason, label);
  }
});

test("Hotmart: acha a aula pelo título ou pela data e diz o estado", () => {
  const title = "Mentoria LUME — Tema — 14/12/2026";
  const pages = [
    { name: "Mentoria LUME — Outro — 07/12/2026", is_published: true, has_media: true },
    { name: "Mentoria LUME - Tema - 14/12/2026", is_published: true, has_media: true },
  ];
  assert.equal(findLesson(pages, title, DAY)?.name, "Mentoria LUME - Tema - 14/12/2026");
  assert.equal(findLesson([{ name: "Mentoria ao vivo 14/12" }], title, DAY)?.name, "Mentoria ao vivo 14/12");
  assert.equal(findLesson([{ name: "Boas-vindas" }], title, DAY), null);
  assert.equal(lessonState(null), "nao_existe");
  assert.equal(lessonState({ is_published: true, has_media: true }), "publicada_com_video");
  assert.equal(lessonState({ is_published: true, has_media: false }), "existe_sem_video");
  assert.equal(lessonState({ is_published: false, has_media: true }), "existe_nao_publicada");
});

const hotmartConfig: HotmartConfig = {
  clientId: "cid", clientSecret: "secret", basic: "YmFzaWM=", subdomain: "jornada", moduleId: null, moduleName: "Mentorias Ao Vivo", productId: "7363140",
};

test("Hotmart: usa só os endereços oficiais de leitura e nunca escreve", async () => {
  const calls: Array<{ url: string; method: string; auth: string }> = [];
  const fetcher = async (url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    calls.push({ url, method: init?.method ?? "GET", auth: headers.get("Authorization") ?? "" });
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    if (url.startsWith("https://api-sec-vlc.hotmart.com/security/oauth/token?")) return json({ access_token: "tok", expires_in: 3600 });
    if (url.includes("/club/api/v1/modules?") && url.includes("is_extra=true")) return json([{ module_id: "mod1", name: "Mentorias ao vivo", is_extra: true }]);
    if (url.includes("/club/api/v1/modules?")) return json([{ module_id: "mod0", name: "Boas-vindas" }]);
    if (url.startsWith("https://developers.hotmart.com/club/api/v1/modules/mod1/pages?subdomain=jornada")) return json([{ name: "Mentoria LUME — Tema — 14/12/2026", is_published: true, has_media: true }]);
    return new Response("not found", { status: 404 });
  };
  const result = await checkHotmart(hotmartConfig, "Mentoria LUME — Tema — 14/12/2026", DAY, fetcher);
  assert.deepEqual(result, { checked: true, moduleName: "Mentorias ao vivo", state: "publicada_com_video", pageName: "Mentoria LUME — Tema — 14/12/2026" });
  assert.equal(calls[0]?.method, "POST");
  assert.equal(calls[0]?.auth, "Basic YmFzaWM=");
  assert.ok(calls.slice(1).every((call) => call.method === "GET" && call.auth === "Bearer tok"));
  assert.ok(calls.every((call) => call.url.startsWith("https://api-sec-vlc.hotmart.com/") || call.url.startsWith("https://developers.hotmart.com/club/api/v1/")));
});

test("Hotmart: recusa vira motivo, sem vazar credencial", async () => {
  const result = await checkHotmart(hotmartConfig, "x", DAY, async () => new Response("no", { status: 401 }));
  assert.equal(result.checked, false);
  if (!result.checked) {
    assert.match(result.reason, /401/);
    assert.doesNotMatch(result.reason, /secret|cid|YmFzaWM/);
  }
});

test("ação, cartão e aviso", () => {
  const ready = decideRecording({
    day: DAY,
    sessions: [session("2026-12-14T22:30:00Z", "2026-12-15T00:30:00Z", [rec("r", "2026-12-14T22:31:00Z", "2026-12-15T00:29:00Z")])],
    eventSummary: "Mentoria LUME - Tema",
  });
  assert.equal(actionFor(ready, { checked: false, reason: "sem credenciais" }), "publicar");
  assert.equal(actionFor(ready, { checked: true, moduleName: "M", state: "publicada_com_video", pageName: "x" }), "ja_publicada");
  assert.equal(actionFor(ready, { checked: true, moduleName: "M", state: "existe_sem_video", pageName: "x" }), "completar_aula");
  const report: MentoriaHotmartReport = { day: DAY, mentorUserId: "m", decision: ready, hotmart: { checked: false, reason: "-" }, action: "publicar" };
  const card = inboxCardTitle(report);
  assert.ok(card.length <= 200);
  assert.match(card, /Mentoria LUME — Tema — 14\/12\/2026/);
  assert.match(card, /drive\.google\.com\/file\/d\/file-r/);
  // O aviso aparece na tela bloqueada: sem tema, sem data, sem nome.
  assert.doesNotMatch(noticeBody(report) ?? "", /Tema|14\/12/);
  const blocked: MentoriaHotmartReport = {
    day: "2026-12-21", mentorUserId: "m", hotmart: { checked: false, reason: "-" }, action: "nenhuma",
    decision: { status: "impedida", day: "2026-12-21", reason: "sem_gravacao", detail: "-", notes: [] },
  };
  assert.equal(inboxCardTitle(blocked), "Hotmart: mentoria de 21/12/2026 não publicada, a reunião não foi gravada");
  assert.ok(noticeBody(blocked));
});

test("configuração e agendador: desligado até alguém ligar", () => {
  assert.equal(hotmartMentoriasEnabled({}), false);
  assert.equal(hotmartMentoriasEnabled({ LUME_HOTMART_MENTORIAS: "on" }), true);
  assert.equal(hotmartMentoriasConfig({}).meetingCode, null);
  assert.equal(hotmartMentoriasConfig({ LUME_MENTORIA_COLETIVA_MEET: "nao-e-um-codigo" }).meetingCode, null);
  assert.equal(hotmartMentoriasConfig({ LUME_MENTORIA_COLETIVA_MEET: " ABC-DEFG-HIJ " }).meetingCode, "abc-defg-hij");
  assert.equal(hotmartMentoriasConfig({}).hotmart, null);
  assert.equal(hotmartMentoriasConfig({ HOTMART_CLIENT_ID: "a", HOTMART_CLIENT_SECRET: "b", HOTMART_BASIC: "c", HOTMART_CLUB_SUBDOMAIN: "d" }).hotmart?.productId, "7363140");
  const ids = (env: NodeJS.ProcessEnv) => buildSchedulerFunctions(env).map((fn) => (fn as unknown as { id: (prefix?: string) => string }).id());
  assert.ok(!ids({}).some((id) => id.includes("lua-mentoria-hotmart")));
  assert.ok(ids({ LUME_HOTMART_MENTORIAS: "on" }).some((id) => id.includes("lua-mentoria-hotmart")));
});
