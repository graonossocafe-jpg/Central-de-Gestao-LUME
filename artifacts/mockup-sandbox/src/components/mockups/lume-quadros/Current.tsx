import './_group.css';
import { MoreHorizontal, Plus, Search } from 'lucide-react';

type Task = {
  id: string;
  title: string;
  status: 'later' | 'week' | 'progress' | 'done' | 'not_done';
  priority: 'low' | 'medium' | 'high';
  dueDate: string;
  plannedDate: string;
  description: string;
  assignee: string;
  person?: string;
  overdue?: boolean;
};

const order: Task['status'][] = ['later', 'week', 'progress', 'done', 'not_done'];
const statusLabel: Record<Task['status'], string> = {
  later: 'Depois',
  week: 'Esta semana',
  progress: 'Em andamento',
  done: 'Feito',
  not_done: 'Não feito',
};
const priorityLabel = { low: 'Baixa', medium: 'Média', high: 'Alta' };
const tasks: Task[] = [
  { id: 'welcome', title: 'Revisar a sequência de boas-vindas', status: 'later', priority: 'low', dueDate: '29 nov', plannedDate: '29 nov', description: 'Registro fictício do ambiente de demonstração.', assignee: 'Gean' },
  { id: 'lucas', title: 'Conferir pacote e vigência de Lucas', status: 'week', priority: 'high', dueDate: '25 nov', plannedDate: '25 nov', description: 'Registro fictício do ambiente de demonstração.', assignee: 'Gean', person: 'Lucas Oliveira' },
  { id: 'camila', title: 'Confirmar dados do kit de Camila', status: 'week', priority: 'medium', dueDate: '26 nov', plannedDate: '26 nov', description: 'Registro fictício do ambiente de demonstração.', assignee: 'Gean', person: 'Camila Ribeiro' },
  { id: 'business', title: 'Revisar próximos passos do negócio', status: 'week', priority: 'medium', dueDate: '26 nov', plannedDate: '26 nov', description: 'Registro fictício do ambiente de demonstração.', assignee: 'Gean', person: 'Rafael Almeida' },
  { id: 'marina', title: 'Preparar encontro com Marina', status: 'progress', priority: 'high', dueDate: '25 nov', plannedDate: '25 nov', description: 'Registro fictício do ambiente de demonstração.', assignee: 'Gean', person: 'Marina Costa' },
  { id: 'beatriz', title: 'Registrar retorno combinado com Beatriz', status: 'progress', priority: 'high', dueDate: '24 nov', plannedDate: '24 nov', description: 'Registro fictício do ambiente de demonstração.', assignee: 'Gean', person: 'Beatriz Santos', overdue: true },
];

function TaskBody({ task }: { task: Task }) {
  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className={`h-1.5 w-1.5 rounded-full ${task.priority === 'high' ? 'bg-[hsl(var(--ember))]' : task.priority === 'medium' ? 'bg-[hsl(var(--amber))]' : 'bg-muted-foreground/50'}`} />
        <span className="text-[10.5px] text-muted-foreground">{priorityLabel[task.priority]}</span>
        <span className="text-[10.5px] text-muted-foreground">· Equipe</span>
        {task.overdue && <span className="ml-auto rounded-full border border-[hsl(var(--ember)/.4)] bg-[hsl(var(--ember)/.1)] px-2 py-0.5 text-[11px] text-[hsl(24_95%_66%)]">prazo vencido</span>}
      </div>
      <div className="mt-1.5 text-sm font-medium leading-snug">{task.title}</div>
      <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{task.description}</p>
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
        <span className={task.overdue ? 'text-[hsl(24_95%_66%)]' : ''}>prazo {task.dueDate}</span>
        <span>planejada {task.plannedDate}</span>
        {task.person && <span>{task.person}</span>}
        <span>{task.assignee}</span>
      </div>
    </>
  );
}

export function Current() {
  return (
    <div className="dark min-h-screen px-5 py-7 md:px-8 md:py-8">
      <header className="rise mb-6 flex flex-col gap-4 md:mb-8 md:flex-row md:items-end md:justify-between">
        <div className="min-w-0">
          <div className="eyebrow">Compromissos visíveis</div>
          <h1 className="font-display mt-1.5 text-3xl leading-[1.05] md:text-[40px]">Quadro</h1>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">Mova pelo menu de cada cartão ou arraste. Prazo vencido é sinalizado, nunca empurrado de coluna.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input aria-label="Buscar tarefas" placeholder="Buscar tarefas" className="w-56 rounded-full border border-input bg-card py-2 pl-9 pr-3 text-sm outline-none placeholder:text-muted-foreground" />
          </label>
          <button className="inline-flex items-center rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">
            <Plus className="mr-1.5 h-4 w-4" /> Nova tarefa
          </button>
        </div>
      </header>
      <div className="-mx-2 flex snap-x gap-3 overflow-x-auto px-2 pb-4 md:mx-0 md:grid md:grid-cols-5 md:overflow-visible md:px-0">
        {order.map((status) => {
          const column = tasks.filter((task) => task.status === status);
          return (
            <section key={status} className="w-[78vw] shrink-0 snap-start rounded-2xl border border-border bg-card/40 p-2.5 sm:w-[300px] md:w-auto">
              <div className="mb-2 flex items-center justify-between px-1.5 pt-1">
                <span className={`text-xs font-semibold ${status === 'progress' ? 'text-amber' : status === 'done' ? 'text-[hsl(150_35%_68%)]' : ''}`}>{statusLabel[status]}</span>
                <span className="font-mono text-[11px] text-muted-foreground">{column.length}</span>
              </div>
              <div className="min-h-[80px] space-y-2">
                {column.map((task) => (
                  <article key={task.id} className="lift group rounded-xl border border-border bg-card p-3">
                    <div className="float-right -mr-1 -mt-1 rounded-md p-1 text-muted-foreground"><MoreHorizontal className="h-4 w-4" /></div>
                    <TaskBody task={task} />
                  </article>
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
