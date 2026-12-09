export default function PontoA() {
  return (
    <div className="relative h-screen w-screen overflow-hidden bg-bg text-text">
      <div className="absolute left-[7vw] top-[9vh] w-[53vw]">
        <h1 className="font-display text-[4.25vw] font-semibold leading-[1.08] tracking-[-0.035em] [text-wrap:balance]">
          O Ponto A dá clareza ao ponto de partida.
        </h1>
      </div>
      <div className="absolute right-[7vw] top-[13vh] h-[70vh] w-[28vw] bg-[#1b1916]">
        <div className="absolute left-[4vw] top-[8vh] h-[47vh] w-[20vw] rounded-t-full border border-[#5c4937]" />
        <div className="absolute left-[7vw] top-[21vh] h-[34vh] w-[14vw] rounded-t-full border border-[#82562f]" />
        <div className="absolute bottom-[15vh] left-[13.9vw] h-[17vh] w-[1px] bg-primary" />
        <div className="absolute bottom-[31vh] left-[13vw] h-[1.8vw] w-[1.8vw] rounded-full bg-primary" />
      </div>
      <div className="absolute left-[7vw] top-[34vh] w-[53vw]">
        <div className="flex items-start gap-[2vw] border-t border-[#45403a] py-[2.4vh]">
          <span className="mt-[0.5vh] h-[0.8vw] w-[0.8vw] shrink-0 rounded-full bg-primary" />
          <p className="text-[2.15vw] leading-[1.35]">O que está acontecendo hoje</p>
        </div>
        <div className="flex items-start gap-[2vw] border-t border-[#45403a] py-[2.4vh]">
          <span className="mt-[0.5vh] h-[0.8vw] w-[0.8vw] shrink-0 rounded-full bg-primary" />
          <p className="text-[2.15vw] leading-[1.35]">O que já ajuda</p>
        </div>
        <div className="flex items-start gap-[2vw] border-t border-[#45403a] py-[2.4vh]">
          <span className="mt-[0.5vh] h-[0.8vw] w-[0.8vw] shrink-0 rounded-full bg-primary" />
          <p className="text-[2.15vw] leading-[1.35]">O que precisa de atenção</p>
        </div>
        <div className="flex items-start gap-[2vw] border-y border-[#45403a] py-[2.4vh]">
          <span className="mt-[0.5vh] h-[0.8vw] w-[0.8vw] shrink-0 rounded-full bg-primary" />
          <p className="max-w-[45vw] text-[2.15vw] leading-[1.35]">Sem comparar sua história à de outra pessoa.</p>
        </div>
      </div>
    </div>
  );
}
