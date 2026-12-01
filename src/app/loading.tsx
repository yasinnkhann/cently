export default function Loading() {
  return (
    <div className="min-h-screen bg-[#f6f8fc] flex flex-col lg:flex-row">
      {/* Sidebar skeleton */}
      <aside className="hidden lg:flex w-64 shrink-0 bg-white border-r border-slate-200/90 p-4 flex-col gap-3">
        <div className="h-10 w-36 rounded-xl bg-slate-100 animate-pulse" />
        <div className="space-y-2 pt-3 flex-1">
          {Array.from({ length: 7 }).map((_, i) => (
            <div key={i} className="h-9 rounded-xl bg-slate-100 animate-pulse" />
          ))}
        </div>
        <div className="h-24 rounded-xl bg-slate-100 animate-pulse" />
      </aside>

      {/* Main dashboard skeleton */}
      <div className="flex-1 flex flex-col min-w-0">
        <div className="h-16 bg-white/90 border-b border-slate-200/90 px-6 flex items-center justify-between">
          <div className="h-8 w-40 rounded-xl bg-slate-100 animate-pulse" />
          <div className="h-8 w-44 rounded-xl bg-slate-100 animate-pulse" />
        </div>
        <div className="p-6 max-w-7xl w-full mx-auto space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div
                key={i}
                className="h-28 rounded-2xl bg-white border border-slate-200/90 p-5 space-y-3"
              >
                <div className="h-3 w-24 rounded bg-slate-100 animate-pulse" />
                <div className="h-7 w-32 rounded bg-slate-100 animate-pulse" />
                <div className="h-3 w-28 rounded bg-slate-100 animate-pulse" />
              </div>
            ))}
          </div>
          <div className="h-64 rounded-2xl bg-white border border-slate-200/90 animate-pulse" />
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="h-56 rounded-2xl bg-white border border-slate-200/90 animate-pulse" />
            <div className="h-56 rounded-2xl bg-white border border-slate-200/90 animate-pulse" />
          </div>
        </div>
      </div>
    </div>
  );
}
