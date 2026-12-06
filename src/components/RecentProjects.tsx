import type { RecentProject } from '../types/dashboard';
import { CheckCircle2, AlertTriangle, FolderOpen, ArrowRight } from 'lucide-react';

interface RecentProjectsProps {
  projects: RecentProject[];
  onSelect: (id: string) => void;
  loadingProjectId?: string | null;
}

function badgeColor(progress: number) {
  if (progress >= 90) return 'bg-emerald-500/10 text-emerald-300 border border-emerald-500/20';
  if (progress >= 60) return 'bg-sky-500/10 text-sky-300 border border-sky-500/20';
  if (progress >= 30) return 'bg-amber-500/10 text-amber-300 border border-amber-500/20';
  return 'bg-violet-500/10 text-violet-300 border border-violet-500/20';
}

export default function RecentProjects({ projects, onSelect, loadingProjectId }: RecentProjectsProps) {
  return (
    <div className="space-y-4 rounded-3xl border border-slate-800 bg-slate-950/95 p-6 shadow-xl shadow-slate-950/30">
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-sm uppercase tracking-[0.32em] text-slate-500">Workspace Projects</p>
          <h2 className="text-xl font-semibold text-white">Project Registry</h2>
        </div>
        <span className="rounded-full bg-violet-500/10 px-3 py-1 text-xs uppercase tracking-[0.24em] text-violet-300 border border-violet-500/20">
          {projects.filter(p => p.isValid !== false).length} Valid Projects
        </span>
      </div>

      <div className="space-y-3">
        {projects.length === 0 ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900 p-8 text-center text-slate-500">
            No projects in workspace. Use &quot;Create New Project&quot; above to clone or bootstrap.
          </div>
        ) : (
          projects.map((project) => {
            const isValid = project.isValid !== false;
            const isLoading = loadingProjectId === project.id;

            return (
              <div 
                key={project.id} 
                onClick={() => isValid && onSelect(project.id)}
                className={`group rounded-2xl border p-4 transition-all ${
                  isValid 
                    ? 'border-slate-800 bg-slate-900/90 hover:border-violet-500/60 hover:bg-slate-850 cursor-pointer shadow-sm hover:shadow-violet-950/20' 
                    : 'border-slate-800/50 bg-slate-950/50 opacity-60 cursor-not-allowed'
                }`}
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <FolderOpen size={18} className={isValid ? 'text-violet-400' : 'text-slate-500'} />
                      <p className="font-semibold text-white truncate text-base">{project.name || project.id}</p>
                      
                      {isValid ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-400 border border-emerald-500/20">
                          <CheckCircle2 size={11} />
                          <span>Valid</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/10 px-2 py-0.5 text-[10px] font-medium text-rose-400 border border-rose-500/20">
                          <AlertTriangle size={11} />
                          <span>Invalid Structure</span>
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-slate-400">
                      {project.modules} Modules · Last opened {project.lastOpened}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className={`rounded-full px-2.5 py-1 text-xs font-medium uppercase tracking-[0.16em] ${badgeColor(project.progress)}`}>
                      {project.progress}%
                    </span>

                    {isValid && (
                      <span className="opacity-0 group-hover:opacity-100 transition flex items-center justify-center h-8 w-8 rounded-full bg-violet-600/20 text-violet-400">
                        <ArrowRight size={14} />
                      </span>
                    )}
                  </div>
                </div>

                <div className="mt-3 flex items-center justify-between text-xs text-slate-400 pt-2 border-t border-slate-800/60">
                  <span>Status: <strong className="text-slate-300 font-medium">{project.status}</strong></span>
                  {isValid ? (
                    <span className="text-violet-400 font-medium group-hover:underline">
                      {isLoading ? 'Loading workspace...' : 'Open Project →'}
                    </span>
                  ) : (
                    <span className="text-rose-400/80 italic">Lacks root worktree or circuit definitions</span>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
