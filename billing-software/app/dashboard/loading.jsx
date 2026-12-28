// app/dashboard/loading.tsx
export default function DashboardLoading() {
    return (<div className="p-6 md:p-8 space-y-6 animate-pulse">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-2">
          <div className="h-3 w-32 bg-slate-200 dark:bg-slate-800 rounded-md"/>
          <div className="h-8 w-64 bg-slate-200 dark:bg-slate-800 rounded-xl"/>
          <div className="h-3 w-80 bg-slate-100 dark:bg-slate-800/60 rounded-md"/>
        </div>
        <div className="h-10 w-40 bg-slate-200 dark:bg-slate-800 rounded-xl"/>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[1, 2, 3, 4].map((i) => (<div key={i} className="h-28 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-4 space-y-3">
            <div className="h-3 w-24 bg-slate-200 dark:bg-slate-800 rounded"/>
            <div className="h-7 w-32 bg-slate-200 dark:bg-slate-800 rounded-lg"/>
            <div className="h-2.5 w-20 bg-slate-100 dark:bg-slate-800/60 rounded"/>
          </div>))}
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-4 space-y-3">
        <div className="h-10 w-full bg-slate-100 dark:bg-slate-800 rounded-xl"/>
        <div className="space-y-2.5 pt-2">
          {[1, 2, 3, 4, 5, 6].map((r) => (<div key={r} className="h-12 w-full bg-slate-100/80 dark:bg-slate-800/50 rounded-xl"/>))}
        </div>
      </div>
    </div>);
}
