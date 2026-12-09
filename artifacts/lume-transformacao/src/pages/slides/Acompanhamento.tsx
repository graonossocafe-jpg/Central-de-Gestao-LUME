export default function Acompanhamento() {
  return (
    <div className="relative h-screen w-screen overflow-hidden bg-bg text-text">
      <div className="absolute left-[7vw] top-[9vh] w-[70vw]">
        <h1 className="font-display text-[4.25vw] font-semibold leading-[1.08] tracking-[-0.04em] [text-wrap:balance]">
          Acompanhamento ajuda a revisar o percurso.
        </h1>
      </div>
      <div className="absolute left-[7vw] top-[38vh] w-[86vw]">
        <div className="grid grid-cols-[24vw_1fr] items-center border-t border-[#51483d] py-[3.4vh]">
          <div className="ml-[0.2vw] h-[1.1vw] w-[1.1vw] rounded-full bg-primary" />
          <p className="text-[2.15vw] leading-[1.4]">Conversar sobre dificuldades e aprendizados</p>
        </div>
        <div className="grid grid-cols-[24vw_1fr] items-center border-t border-[#51483d] py-[3.4vh]">
          <div className="ml-[0.2vw] h-[1.1vw] w-[1.1vw] rounded-full border border-accent" />
          <p className="text-[2.15vw] leading-[1.4]">Observar evidências, não supor progresso</p>
        </div>
        <div className="grid grid-cols-[24vw_1fr] items-center border-y border-[#51483d] py-[3.4vh]">
          <div className="ml-[0.2vw] h-[1.1vw] w-[1.1vw] rounded-full border border-accent" />
          <p className="text-[2.15vw] leading-[1.4]">Ajustar os próximos passos em conjunto</p>
        </div>
      </div>
    </div>
  );
}
