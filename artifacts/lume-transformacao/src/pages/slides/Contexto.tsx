export default function Contexto() {
  return (
    <div className="relative h-screen w-screen overflow-hidden bg-bg text-text">
      <div className="absolute left-[7vw] top-[9vh] w-[72vw]">
        <h1 className="font-display text-[4.4vw] font-semibold leading-[1.08] tracking-[-0.04em] [text-wrap:balance]">
          O percurso se adapta ao seu contexto.
        </h1>
      </div>
      <div className="absolute left-[7vw] top-[39vh] grid w-[86vw] grid-cols-3">
        <div className="min-h-[35vh] border-t-[0.45vh] border-primary pr-[3vw] pt-[3vh]">
          <p className="max-w-[24vw] text-[2.15vw] leading-[1.45]">Cada caminho começa no que a pessoa precisa</p>
        </div>
        <div className="min-h-[35vh] border-t-[0.45vh] border-[#66523c] px-[3vw] pt-[3vh]">
          <p className="max-w-[24vw] text-[2.15vw] leading-[1.45]">As prioridades partem da vida real</p>
        </div>
        <div className="min-h-[35vh] border-t-[0.45vh] border-[#66523c] pl-[3vw] pt-[3vh]">
          <p className="max-w-[24vw] text-[2.15vw] leading-[1.45]">A jornada não segue um roteiro rígido para todos</p>
        </div>
      </div>
      <div className="absolute bottom-0 right-0 h-[17vh] w-[33vw] bg-[#1b1916]" />
      <div className="absolute bottom-[9vh] right-[7vw] h-[8vh] w-[19vw] rounded-t-full border border-[#795332]" />
    </div>
  );
}
