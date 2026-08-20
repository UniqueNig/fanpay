import React from "react";

// Shared Previous/Next control for the skip-as-cursor pagination convention
// used across every admin/user list route (`cursor` query param = skip
// offset, response includes `nextCursor`). Caller owns the cursor/history
// state; this just renders the two buttons and stays hidden when there's
// nothing to page through.
const CursorPager = ({ canPrev, canNext, onPrev, onNext, loading }) => {
  if (!canPrev && !canNext) return null;
  return (
    <div className="flex items-center justify-between mt-5">
      <button
        onClick={onPrev}
        disabled={!canPrev || loading}
        className="bg-surface border border-line hover:bg-surface text-ink/60 hover:text-ink font-dm text-xs px-4 py-2 rounded-xl transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
      >
        Previous
      </button>
      <button
        onClick={onNext}
        disabled={!canNext || loading}
        className="bg-surface border border-line hover:bg-surface text-ink/60 hover:text-ink font-dm text-xs px-4 py-2 rounded-xl transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
      >
        Next
      </button>
    </div>
  );
};

export default CursorPager;
