"use client";

import { Highlight, type PrismTheme } from "prism-react-renderer";
import type { KeyboardEvent, Ref } from "react";

const theme: PrismTheme = {
  plain: { color: "#eaf0f1" },
  styles: [
    { types: ["comment"], style: { color: "#93abb5", fontStyle: "italic" } },
    { types: ["keyword", "boolean"], style: { color: "#8fd0dd" } },
    { types: ["string"], style: { color: "#ead39f" } },
    { types: ["number"], style: { color: "#f3b89d" } },
    { types: ["function"], style: { color: "#b9d9ff" } },
    { types: ["punctuation", "operator"], style: { color: "#b8c8cf" } },
  ],
};

/** Both layers must place every character in the same spot, so they share these exact metrics. */
const TEXT = "font-code col-start-1 row-start-1 m-0 min-h-full py-4 pr-6 pl-14 text-sm leading-6 whitespace-pre";

/**
 * A plain textarea whose own text is invisible, on top of the same text in colour. Undo, spell-out by screen readers,
 * mobile keyboards and selection all stay the browser's own.
 */
export function Editor({ value, onChange, onRun, errorLine, ref }: { value: string; onChange: (value: string) => void; onRun: () => void; errorLine: number | undefined; ref: Ref<HTMLTextAreaElement> }) {
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      onRun();
    }
  };
  return (
    <div className="max-h-[26rem] min-h-52 overflow-auto rounded-t-lg bg-ink has-focus-visible:outline-3 has-focus-visible:-outline-offset-3 has-focus-visible:outline-middle">
      <div className="grid min-h-52 w-max min-w-full">
        <Highlight theme={theme} code={value} language="sql">
          {({ tokens, getLineProps, getTokenProps }) => (
            <pre aria-hidden className={`${TEXT} pointer-events-none`} style={{ color: theme.plain.color }}>
              {tokens.map((line, i) => {
                const { className, ...props } = getLineProps({ line });
                return (
                  <div key={i} {...props} className={`${className} relative ${errorLine === i + 1 ? "-mr-6 -ml-14 bg-buoy/45 pr-6 pl-14" : ""}`}>
                    <span className={`absolute left-0 w-9 text-right select-none ${errorLine === i + 1 ? "text-white" : "-ml-14 text-[#7f98a3]"}`}>{i + 1}</span>
                    {line.map((token, k) => <span key={k} {...getTokenProps({ token })} />)}
                  </div>
                );
              })}
            </pre>
          )}
        </Highlight>
        <textarea
          ref={ref} value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown} aria-label="SQL query" aria-invalid={errorLine ? true : undefined}
          spellCheck={false} autoCapitalize="off" autoCorrect="off" autoComplete="off" wrap="off"
          className={`${TEXT} resize-none overflow-hidden bg-transparent text-transparent caret-white outline-none selection:bg-middle/50 selection:text-transparent`}
        />
      </div>
    </div>
  );
}
