export default function Acao() {
  return (
    <div className="relative h-screen w-screen overflow-hidden bg-bg text-text">
      <div className="absolute left-[7vw] top-[9vh] w-[58vw]">
        <h1 className="font-display text-[4.4vw] font-semibold leading-[1.08] tracking-[-0.04em] [text-wrap:balance]">
          A ação transforma intenção em prática.
        </h1>
      </div>
      <div className="absolute left-[7vw] top-[35vh] flex w-[86vw]">
        <div className="flex h-[42vh] w-[28vw] flex-col justify-between bg-[#f37b20] p-[3vw] text-[#21170f]">
          <div className="h-[4vw] w-[4vw] rounded-full border border-[#51351c]" />
          <p className="max-w-[21vw] text-[2.15vw] font-semibold leading-[1.4]">Praticar, testar e executar</p>
        </div>
        <div className="flex h-[42vh] w-[29vw] flex-col justify-between border-y border-[#51483d] px-[3vw] py-[4vh]">
          <div className="h-[4vw] w-[4vw] rounded-full border border-[#a56a36]" />
          <p className="max-w-[22vw] text-[2.15vw] leading-[1.4]">Construir estrutura que apoie o objetivo</p>
        </div>
        <div className="flex h-[42vh] w-[29vw] flex-col justify-between border-y border-[#51483d] px-[3vw] py-[4vh]">
          <div className="h-[4vw] w-[4vw] rounded-full border border-[#a56a36]" />
          <p className="max-w-[22vw] text-[2.15vw] leading-[1.4]">Ajustar o plano conforme o que acontece</p>
        </div>
      </div>
      <div className="absolute bottom-[12vh] left-[7vw] h-[1px] w-[86vw] bg-[#51483d]" />
    </div>
  );
}
