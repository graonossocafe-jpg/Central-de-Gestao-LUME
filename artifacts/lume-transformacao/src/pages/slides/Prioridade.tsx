export default function Prioridade() {
  return (
    <div className="relative h-screen w-screen overflow-hidden bg-bg text-text">
      <div className="absolute inset-y-0 right-0 w-[37vw] bg-[#1b1916]" />
      <div className="absolute left-[7vw] top-[10vh] w-[60vw]">
        <h1 className="font-display text-[4.35vw] font-semibold leading-[1.08] tracking-[-0.04em] [text-wrap:balance]">
          Uma prioridade aponta o próximo passo.
        </h1>
      </div>
      <div className="absolute left-[7vw] top-[37vh] w-[56vw]">
        <div className="flex items-center gap-[2.2vw] py-[2.4vh]">
          <div className="h-[1.2vw] w-[1.2vw] rounded-full bg-primary" />
          <p className="text-[2.2vw] leading-[1.4]">Escolher o que vem primeiro</p>
        </div>
        <div className="ml-[0.55vw] h-[6vh] border-l border-[#70583f]" />
        <div className="flex items-center gap-[2.2vw] py-[2.4vh]">
          <div className="h-[1.2vw] w-[1.2vw] rounded-full border border-accent" />
          <p className="max-w-[49vw] text-[2.2vw] leading-[1.4]">Separar o essencial do que pode esperar</p>
        </div>
        <div className="ml-[0.55vw] h-[6vh] border-l border-[#70583f]" />
        <div className="flex items-center gap-[2.2vw] py-[2.4vh]">
          <div className="h-[1.2vw] w-[1.2vw] rounded-full border border-accent" />
          <p className="max-w-[49vw] text-[2.2vw] leading-[1.4]">Definir uma ação possível para começar</p>
        </div>
      </div>
      <div className="absolute right-[8vw] top-[26vh] flex h-[54vh] w-[23vw] items-end bg-primary px-[3vw] pb-[7vh]">
        <div className="h-[31vh] w-[1px] bg-[#51351c]" />
        <div className="mb-[30vh] ml-[-0.7vw] h-[1.4vw] w-[1.4vw] rounded-full bg-[#51351c]" />
      </div>
    </div>
  );
}
