import { FileKindIcon } from "./FileKindIcon.js";

/** El nombre del único PDF y sus datos, arriba de sus páginas. */
export function PdfHeader({
  name,
  detail,
  children,
}: {
  readonly name: string;
  readonly detail: string;
  readonly children?: React.ReactNode;
}) {
  return (
    <div className="flex min-h-14 shrink-0 items-center gap-3 border-b border-border pl-5 pr-2.5">
      <FileKindIcon kind="pdf" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-text-primary" title={name}>
          {name}
        </span>
        <span className="block truncate text-[12.5px] leading-[17px] text-text-secondary">
          {detail}
        </span>
      </span>
      {children}
    </div>
  );
}
