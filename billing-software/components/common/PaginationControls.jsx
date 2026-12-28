'use client';
import React from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
export function PaginationControls({ currentPage, totalPages, totalItems, pageSize, onPageChange, onPageSizeChange, isLoading = false, itemLabel = 'records', }) {
    const safeTotalPages = Math.max(1, totalPages);
    const safePage = Math.min(Math.max(1, currentPage), safeTotalPages);
    const startItem = totalItems === 0 ? 0 : (safePage - 1) * pageSize + 1;
    const endItem = Math.min(safePage * pageSize, totalItems);
    // Compute compact window of page numbers
    const getPageNumbers = () => {
        const pages = [];
        if (safeTotalPages <= 7) {
            for (let i = 1; i <= safeTotalPages; i++)
                pages.push(i);
            return pages;
        }
        pages.push(1);
        if (safePage > 3)
            pages.push('ellipsis-left');
        const start = Math.max(2, safePage - 1);
        const end = Math.min(safeTotalPages - 1, safePage + 1);
        for (let i = start; i <= end; i++)
            pages.push(i);
        if (safePage < safeTotalPages - 2)
            pages.push('ellipsis-right');
        pages.push(safeTotalPages);
        return pages;
    };
    return (<div className="flex flex-col sm:flex-row items-center justify-between gap-3 px-4 py-3.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 text-xs">
      <div className="flex items-center gap-3 text-slate-500 dark:text-slate-400">
        <span>
          Showing <b className="text-slate-800 dark:text-slate-200">{startItem}</b>–
          <b className="text-slate-800 dark:text-slate-200">{endItem}</b> of{' '}
          <b className="text-slate-800 dark:text-slate-200">{totalItems}</b> {itemLabel}
        </span>

        {onPageSizeChange && (<div className="flex items-center gap-1.5">
            <span>Rows:</span>
            <select value={pageSize} onChange={(e) => onPageSizeChange(Number(e.target.value))} disabled={isLoading} className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-xs font-semibold text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-primary">
              <option value={15}>15</option>
              <option value={25}>25</option>
              <option value={50}>50</option>
              <option value={100}>100</option>
            </select>
          </div>)}
      </div>

      <div className="flex items-center gap-1">
        <button type="button" onClick={() => onPageChange(1)} disabled={safePage <= 1 || isLoading} className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 disabled:pointer-events-none transition cursor-pointer" title="First page">
          <ChevronsLeft className="w-3.5 h-3.5"/>
        </button>
        <button type="button" onClick={() => onPageChange(safePage - 1)} disabled={safePage <= 1 || isLoading} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 disabled:pointer-events-none transition cursor-pointer">
          <ChevronLeft className="w-3.5 h-3.5"/>
          <span className="hidden sm:inline">Prev</span>
        </button>

        <div className="flex items-center gap-1 mx-1">
          {getPageNumbers().map((p, idx) => typeof p === 'number' ? (<button key={p} type="button" onClick={() => onPageChange(p)} disabled={isLoading} className={`min-w-[28px] h-7 px-2 rounded-lg font-bold transition cursor-pointer ${p === safePage
                ? 'bg-primary text-white shadow-xs'
                : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'}`}>
                {p}
              </button>) : (<span key={`${p}-${idx}`} className="px-1 text-slate-400">
                ...
              </span>))}
        </div>

        <button type="button" onClick={() => onPageChange(safePage + 1)} disabled={safePage >= safeTotalPages || isLoading} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 disabled:pointer-events-none transition cursor-pointer">
          <span className="hidden sm:inline">Next</span>
          <ChevronRight className="w-3.5 h-3.5"/>
        </button>
        <button type="button" onClick={() => onPageChange(safeTotalPages)} disabled={safePage >= safeTotalPages || isLoading} className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 disabled:pointer-events-none transition cursor-pointer" title="Last page">
          <ChevronsRight className="w-3.5 h-3.5"/>
        </button>
      </div>
    </div>);
}
