export default function Inicio() {
  return (
    <div className="relative h-screen w-screen overflow-hidden bg-bg text-text">
      <div className="absolute inset-y-0 right-0 w-[39vw] bg-[#1b1916]" />
      <div className="absolute right-[7vw] top-[13vh] h-[66vh] w-[26vw] rounded-t-full border border-[#494035]" />
      <div className="absolute right-[13vw] top-[24vh] h-[49vh] w-[15vw] rounded-t-full border border-[#76502e]" />
      <div className="absolute right-[19.9vw] top-[39vh] h-[29vh] w-[1px] bg-accent" />
      <div className="absolute right-[18.9vw] top-[37vh] h-[2vw] w-[2vw] rounded-full bg-accent" />
      <div className="absolute left-[8vw] top-[29vh] w-[58vw]">
        <h1 className="max-w-[58vw] font-display text-[5.5vw] font-semibold leading-[1.05] tracking-[-0.045em] text-text [text-wrap:balance]">
          A transformação começa no ponto em que você está.
        </h1>
        <p className="mt-[4vh] max-w-[44vw] text-[2.15vw] leading-[1.5] text-[#c8c0b7]">
          Um percurso LUME construído com você, a partir do que importa agora.
        </p>
      </div>
      <div className="absolute bottom-[11vh] left-[8vw] h-[0.35vh] w-[12vw] bg-primary" />
    </div>
  );
}
