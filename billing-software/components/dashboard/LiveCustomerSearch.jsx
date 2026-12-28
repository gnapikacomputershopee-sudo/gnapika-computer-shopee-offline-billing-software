'use client';
import { useState, useEffect, useRef } from 'react';
import { Search, Phone, MapPin, ArrowRight, Wrench } from 'lucide-react';
import Link from 'next/link';
export function LiveCustomerSearch() {
    const [query, setQuery] = useState('');
    const [results, setResults] = useState([]);
    const [loading, setLoading] = useState(false);
    const [hasSearched, setHasSearched] = useState(false);
    const abortRef = useRef(null);
    useEffect(() => {
        const trimmed = query.trim();
        if (!trimmed) {
            abortRef.current?.abort();
            setResults([]);
            setHasSearched(false);
            setLoading(false);
            return;
        }
        const timer = setTimeout(async () => {
            abortRef.current?.abort();
            const controller = new AbortController();
            abortRef.current = controller;
            setLoading(true);
            try {
                const res = await fetch(`/api/customers?lean=1&includeServices=1&q=${encodeURIComponent(trimmed)}`, { signal: controller.signal });
                if (res.ok) {
                    const data = await res.json();
                    setResults(Array.isArray(data) ? data : []);
                    setHasSearched(true);
                }
            }
            catch (err) {
                if (err?.name !== 'AbortError') {
                    console.error('Search error', err);
                }
            }
            finally {
                if (!controller.signal.aborted) {
                    setLoading(false);
                }
            }
        }, 150);
        return () => {
            clearTimeout(timer);
        };
    }, [query]);
    return (<div className="w-full relative">
      <div className="relative">
        <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-slate-400">
          <Search className="w-5 h-5 text-primary"/>
        </div>
        <input type="text" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Instant Search by Phone, Name, GSTIN, or Service Ref #..." className="w-full pl-12 pr-10 py-3.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent text-sm text-slate-900 dark:text-white placeholder-slate-400"/>
        {loading && (<div className="absolute inset-y-0 right-0 pr-4 flex items-center">
            <div className="w-4 h-4 border-2 border-primary/30 border-t-primary rounded-full animate-spin"/>
          </div>)}
      </div>

      {/* Dropdown Results */}
      {hasSearched && (<div className="absolute z-50 left-0 right-0 mt-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl overflow-hidden max-h-96 overflow-y-auto">
          {results.length === 0 ? (<div className="p-6 text-center text-sm text-slate-500">
              No matching customers found for &quot;{query}&quot;
            </div>) : (<div className="divide-y divide-slate-100 dark:divide-slate-800">
              {results.map((c) => (<Link key={c.id} href={`/dashboard/customers/${c.id}`} className="flex items-center justify-between p-4 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition" onClick={() => setQuery('')}>
                  <div className="flex items-start gap-3">
                    <div className="w-9 h-9 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center font-semibold text-sm shrink-0">
                      {c.customer_name?.charAt(0).toUpperCase()}
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <h4 className="font-semibold text-slate-900 dark:text-white text-sm">
                          {c.customer_name}
                        </h4>
                        {c.matchedServiceRef && (<span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-orange-50 text-orange-700 text-[10px] font-bold font-mono">
                            <Wrench className="w-2.5 h-2.5"/>
                            {c.matchedServiceRef}
                          </span>)}
                      </div>
                      <div className="flex items-center gap-3 text-xs text-slate-500 mt-0.5">
                        {c.phone_number && (<span className="flex items-center gap-1">
                            <Phone className="w-3 h-3"/>
                            {c.phone_number}
                          </span>)}
                        {c.address && (<span className="flex items-center gap-1 truncate max-w-xs">
                            <MapPin className="w-3 h-3 shrink-0"/>
                            {c.address}
                          </span>)}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 text-xs font-medium text-primary shrink-0">
                    <span>View Customer</span>
                    <ArrowRight className="w-3.5 h-3.5"/>
                  </div>
                </Link>))}
            </div>)}
        </div>)}
    </div>);
}
