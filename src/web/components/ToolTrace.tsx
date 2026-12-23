import React, { useState } from 'react';
import { ChevronDown, ChevronRight, ShieldAlert, ShieldCheck, Wrench, AlertTriangle, Clock } from 'lucide-react';
import type { ToolCallTrace } from '../../shared/types.js';

const GUARDRAIL_META: Record<string, { label: string; cls: string }> = {
  allergen: { label: 'Allergen Guard', cls: 'bg-red-50 text-red-700 border-red-200' },
  diet: { label: 'Diet Guard', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  budget: { label: '₹2,000 Guard', cls: 'bg-orange-50 text-orange-700 border-orange-200' },
  closed: { label: 'Closed Guard', cls: 'bg-stone-100 text-stone-700 border-stone-300' },
  confirmation: { label: 'Confirm Guard', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  injection: { label: 'Injection Sanitized', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
};

export function ToolTrace({
  traces,
  activeTool,
}: {
  traces: ToolCallTrace[];
  activeTool?: { tool: string; args: Record<string, unknown> } | null;
}) {
  const [open, setOpen] = useState(false);

  if (traces.length === 0 && !activeTool) return null;

  const hasGuardrail = traces.some((t) => t.guardrail);
  const hasError = traces.some((t) => t.is_error);
  const totalMs = traces.reduce((s, t) => s + t.duration_ms, 0);

  return (
    <div className="mb-2 rounded-xl border border-stone-200 bg-stone-50/90 text-xs overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center justify-between gap-2 px-3 py-1.5 hover:bg-stone-100 transition text-left"
      >
        <div className="flex items-center gap-2 min-w-0">
          {open ? <ChevronDown className="w-3.5 h-3.5 text-stone-500 shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 text-stone-500 shrink-0" />}
          <Wrench className="w-3.5 h-3.5 text-orange-600 shrink-0" />
          <span className="font-medium text-stone-700 truncate">
            {activeTool
              ? `Calling MCP: ${activeTool.tool}...`
              : `${traces.length} MCP tool call${traces.length === 1 ? '' : 's'}`}
          </span>
          {hasError && (
            <span className="inline-flex items-center gap-1 rounded-full bg-red-50 border border-red-200 text-red-700 px-1.5 py-0.5 text-[10px] font-medium">
              <ShieldAlert className="w-3 h-3" /> Blocked
            </span>
          )}
          {!hasError && hasGuardrail && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 px-1.5 py-0.5 text-[10px] font-medium">
              <ShieldCheck className="w-3 h-3" /> Guardrail Active
            </span>
          )}
        </div>
        {!activeTool && (
          <span className="inline-flex items-center gap-1 text-[10px] text-stone-500 font-mono shrink-0">
            <Clock className="w-3 h-3" /> {totalMs}ms
          </span>
        )}
      </button>

      {open && (
        <div className="border-t border-stone-200 divide-y divide-stone-200/70 bg-white">
          {traces.map((t) => {
            const gMeta = t.guardrail ? GUARDRAIL_META[t.guardrail] : null;
            return (
              <div key={t.id} className="px-3 py-2 space-y-1">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5">
                    <code className="font-mono font-semibold text-orange-700 bg-orange-50 px-1.5 py-0.5 rounded">
                      {t.tool}
                    </code>
                    {t.is_error && <AlertTriangle className="w-3.5 h-3.5 text-red-600" />}
                    {gMeta && (
                      <span className={`px-1.5 py-0.5 rounded-full border text-[10px] font-medium ${gMeta.cls}`}>
                        {gMeta.label}
                      </span>
                    )}
                  </div>
                  <span className="text-[10px] font-mono text-stone-400">{t.duration_ms}ms</span>
                </div>
                {Object.keys(t.args || {}).length > 0 && (
                  <pre className="font-mono text-[10px] text-stone-500 bg-stone-50 rounded p-1.5 overflow-x-auto">
                    {JSON.stringify(t.args)}
                  </pre>
                )}
                <p className={`text-[11px] ${t.is_error ? 'text-red-700' : 'text-stone-600'}`}>
                  → {t.result_summary}
                </p>
              </div>
            );
          })}
          {activeTool && (
            <div className="px-3 py-2 text-stone-500 flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-orange-500 animate-pulse" />
              <code className="font-mono text-orange-700">{activeTool.tool}</code>
              <span>running...</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
