export const WELCOME_TEST_DEFAULTS = {
  bigFive: {
    title: "Mindset",
    url: "https://mindset.tkcbusiness.com.br/index.html",
    instructions: "Crie sua conta e responda sem pensar muito. A plataforma pode avisar que enviará um código por e-mail, mas esse envio está desabilitado pela LUME: depois de criar a conta, entre no site com seu e-mail e senha. Ao final, envie uma captura do resultado.",
  },
  predominance: {
    title: "Diagnóstico de propósito",
    url: "https://forms.gle/jzN8pZwwVoGQh4DGA",
    instructions: "Responda com calma; quanto mais informações você compartilhar, melhores serão os resultados. Ao terminar, envie uma captura da tela final.",
  },
} as const;

export const WELCOME_TEST_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
export const WELCOME_TEST_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
