export default function PontoB() {
  return (
    <div className="relative h-screen w-screen overflow-hidden bg-bg text-text">
      <div className="absolute left-[7vw] top-[9vh] w-[56vw]">
        <h1 className="font-display text-[4.4vw] font-semibold leading-[1.08] tracking-[-0.04em] [text-wrap:balance]">
          O Ponto B define a mudança desejada.
        </h1>
      </div>
      <div className="absolute left-[7vw] top-[35vh] w-[55vw]">
        <div className="flex gap-[2.2vw] border-t border-[#45403a] py-[3.1vh]">
          <span className="mt-[0.9vh] h-[0.8vw] w-[0.8vw] shrink-0 rounded-full bg-accent" />
          <p className="max-w-[48vw] text-[2.2vw] leading-[1.42]">Pode ser pessoal, profissional ou ligada a um projeto.</p>
        </div>
        <div className="flex gap-[2.2vw] border-t border-[#45403a] py-[3.1vh]">
          <span className="mt-[0.9vh] h-[0.8vw] w-[0.8vw] shrink-0 rounded-full bg-accent" />
          <p className="max-w-[48vw] text-[2.2vw] leading-[1.42]">O objetivo é combinado com você, não copiado de uma fórmula.</p>
        </div>
        <div className="flex gap-[2.2vw] border-y border-[#45403a] py-[3.1vh]">
          <span className="mt-[0.9vh] h-[0.8vw] w-[0.8vw] shrink-0 rounded-full bg-accent" />
          <p className="max-w-[48vw] text-[2.2vw] leading-[1.42]">Ele pode ser revisitado quando o contexto mudar.</p>
        </div>
      </div>
      <div className="absolute right-[7vw] top-[23vh] h-[58vh] w-[26vw] bg-[#f2a23a]">
        <div className="absolute left-[7vw] top-[8vh] h-[43vh] w-[12vw] rounded-t-full border border-[#51351c]" />
        <div className="absolute left-[12.9vw] top-[31vh] h-[17vh] w-[1px] bg-[#51351c]" />
        <div className="absolute left-[12vw] top-[29.7vh] h-[1.8vw] w-[1.8vw] rounded-full bg-[#51351c]" />
      </div>
    </div>
  );
}
