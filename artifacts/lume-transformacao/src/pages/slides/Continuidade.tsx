export default function Continuidade() {
  return (
    <div className="relative h-screen w-screen overflow-hidden bg-bg text-text">
      <div className="absolute inset-y-0 right-0 w-[40vw] bg-[#f2a23a]" />
      <div className="absolute left-[7vw] top-[12vh] w-[58vw]">
        <h1 className="font-display text-[4.45vw] font-semibold leading-[1.08] tracking-[-0.04em] [text-wrap:balance]">
          A jornada busca sustentar autonomia e continuidade.
        </h1>
      </div>
      <div className="absolute left-[7vw] top-[42vh] w-[54vw]">
        <div className="flex items-start gap-[1.8vw] border-t border-[#51483d] py-[2.5vh]">
          <span className="mt-[0.7vh] h-[0.8vw] w-[0.8vw] shrink-0 rounded-full bg-primary" />
          <p className="text-[2.05vw] leading-[1.4]">Clareza sobre o objetivo e a próxima ação</p>
        </div>
        <div className="flex items-start gap-[1.8vw] border-t border-[#51483d] py-[2.5vh]">
          <span className="mt-[0.7vh] h-[0.8vw] w-[0.8vw] shrink-0 rounded-full bg-primary" />
          <p className="text-[2.05vw] leading-[1.4]">Acompanhamento conforme a oferta contratada</p>
        </div>
      </div>
      <div className="absolute bottom-[10vh] left-[7vw] w-[54vw] border-l-[0.45vw] border-primary pl-[2vw]">
        <p className="text-[2vw] leading-[1.4]">O resultado depende do contexto e do trabalho conjunto; não há promessa de um resultado específico.</p>
      </div>
      <div className="absolute right-[8vw] top-[22vh] h-[58vh] w-[24vw] rounded-t-full border border-[#71502d]" />
      <div className="absolute right-[20vw] top-[46vh] h-[34vh] w-[1px] bg-[#71502d]" />
      <div className="absolute right-[19.1vw] top-[44.8vh] h-[1.8vw] w-[1.8vw] rounded-full bg-[#71502d]" />
    </div>
  );
}
