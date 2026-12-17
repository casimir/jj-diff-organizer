/** A ref's name, starred when unsynced. */
export function RefName({ name, unsynced }: { name: string; unsynced: boolean }) {
  return (
    <>
      <span className="min-w-0 truncate">{name}</span>
      {unsynced && <span className="shrink-0">*</span>}
    </>
  );
}
