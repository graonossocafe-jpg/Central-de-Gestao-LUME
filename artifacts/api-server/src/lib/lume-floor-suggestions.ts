import { z } from "zod";
import { callLuaResponsesAPI, LUME_LUA_MODEL } from "./lume-lua-provider";

export const floorPillars = ["morning_ritual", "agenda", "body", "other"] as const;
const suggestionItemSchema = z.object({
  text: z.string().trim().min(2).max(80),
  pillar: z.enum(floorPillars),
}).strict();

const candidateSchema = z.object({
  action: z.enum(["mais_leve", "proximo_passo", "nenhuma"]),
  items: z.array(suggestionItemSchema).max(3),
  message: z.string().trim().min(1).max(180),
}).strict().superRefine((candidate, ctx) => {
  if (candidate.action === "nenhuma" && candidate.items.length !== 0) {
    ctx.addIssue({ code: "custom", message: "Ação nenhuma não pode conter itens." });
  }
  if (candidate.action !== "nenhuma" && candidate.items.length < 1) {
    ctx.addIssue({ code: "custom", message: "Uma proposta precisa conter ao menos um item." });
  }
});

export type FloorSuggestionCandidate = z.infer<typeof candidateSchema>;

const prohibitedContent = /(diagn[oó]stic|tdah|medicamento|medica[cç][aã]o|rem[eé]dio|dosagem|\bdose\b|tratamento|terapia|cura\b|garantid|promet|resultado certo)/i;
const gentleFallback = "Por agora, vamos manter o que já está combinado.";

export function validateFloorSuggestion(
  value: unknown,
  recentDifficultOrConversation: boolean,
): FloorSuggestionCandidate {
  const parsed = candidateSchema.safeParse(value);
  if (!parsed.success) return { action: "nenhuma", items: [], message: gentleFallback };
  const candidate = parsed.data;
  const allText = [candidate.message, ...candidate.items.map((item) => item.text)].join(" ");
  if (prohibitedContent.test(allText)) return { action: "nenhuma", items: [], message: gentleFallback };
  if (candidate.action === "proximo_passo" && recentDifficultOrConversation) {
    return { action: "nenhuma", items: [], message: "Vamos seguir com calma, sem acrescentar um próximo passo agora." };
  }
  return candidate;
}

export type FloorSuggestionInput = {
  floorItems: Array<{ text: string; pillar: string }>;
  checkins: Array<{ date: string; completed: boolean; state: string | null }>;
  weeklyCommitment: string | null;
};

function minimizePromptText(value: string): string {
  return value
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[contato removido]")
    .replace(/\b(?:\+?55\s*)?(?:\(?\d{2}\)?\s*)?(?:9?\d{4})[-.\s]?\d{4}\b/g, "[contato removido]")
    .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, "[dado removido]");
}

export async function requestFloorSuggestion(apiKey: string, input: FloorSuggestionInput) {
  const minimizedInput: FloorSuggestionInput = {
    floorItems: input.floorItems.map((item) => ({ ...item, text: minimizePromptText(item.text) })),
    checkins: input.checkins,
    weeklyCommitment: input.weeklyCommitment ? minimizePromptText(input.weeklyCommitment) : null,
  };
  const response = await callLuaResponsesAPI(apiKey, {
    model: LUME_LUA_MODEL,
    instructions: [
      "Você apoia uma pessoa adulta com TDAH no ciclo Piso e Retorno da LUME.",
      "Receberá somente comportamentos do piso, check-ins recentes e o compromisso da semana, sem identidade pessoal.",
      "Proponha uma mudança pequena e acolhedora, ou nenhuma. Nunca use cobrança, culpa, diagnóstico, orientação clínica, medicamento, dose ou promessa de resultado.",
      "Use a ferramenta obrigatória para devolver uma ação, de 1 a 3 itens curtos quando houver proposta, e uma mensagem breve em tom de amigo.",
      "Não inclua itens pessoais ou informações que não existam no conteúdo recebido.",
    ].join(" "),
    input: JSON.stringify(minimizedInput),
    tools: [{
      type: "function",
      name: "propose_floor_adjustment",
      description: "Retorna uma proposta estruturada para o piso ou decide não sugerir mudança.",
      strict: true,
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["mais_leve", "proximo_passo", "nenhuma"] },
          items: {
            type: "array",
            items: {
              type: "object",
              properties: {
                text: { type: "string" },
                pillar: { type: "string", enum: floorPillars },
              },
              required: ["text", "pillar"],
              additionalProperties: false,
            },
          },
          message: { type: "string" },
        },
        required: ["action", "items", "message"],
        additionalProperties: false,
      },
    }],
    tool_choice: { type: "function", name: "propose_floor_adjustment" },
    max_output_tokens: 350,
  });
  const outputs = Array.isArray(response.output) ? response.output as Array<Record<string, unknown>> : [];
  const call = outputs.find((item) => item.type === "function_call" && item.name === "propose_floor_adjustment");
  if (typeof call?.arguments !== "string") {
    return { action: "nenhuma", items: [], message: gentleFallback };
  }
  try {
    return JSON.parse(call.arguments) as unknown;
  } catch {
    return { action: "nenhuma", items: [], message: gentleFallback };
  }
}
