/**
 * TaskList — the plan inside a project.
 * Groups come from TaskBoard (domain logic); this file only renders them:
 *   NOW (in motion) → UP NEXT (the one next step) → LATER → DONE.
 */
"use client";

import { ArrowUp, BookOpen, Check, ChevronRight, Pause, Pencil, Play, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, IconButton, Input, SectionLabel } from "@/components/ui";
import type { Task, TaskBoard } from "@/lib/models";
import type { TaskPatch } from "@/lib/types";
import { cx } from "@/lib/utils";

export function TaskList({
  board,
  onAdd,
  onUpdate,
  onDelete,
  onSelectTask,
}: {
  board: TaskBoard;
  onAdd: (title: string) => Promise<void>;
  onUpdate: (task: Task, patch: TaskPatch) => Promise<void>;
  onDelete: (task: Task) => Promise<void>;
  /** Clicking a task opens its notepad (how-to + linked note). */
  onSelectTask?: (task: Task) => void;
}) {
  const [newTitle, setNewTitle] = useState("");
  const [adding, setAdding] = useState(false);
  const [showDone, setShowDone] = useState(false);

  const add = async () => {
    const title = newTitle.trim();
    if (!title || adding) return;
    setAdding(true);
    try {
      await onAdd(title);
      setNewTitle("");
    } finally {
      setAdding(false);
    }
  };

  return (
    <div>
      <form onSubmit={(e) => { e.preventDefault(); void add(); }} className="flex gap-2">
        <Input
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
          placeholder="Add the next small step…"
          maxLength={300}
          className="flex-1"
        />
        <Button variant="accent" type="submit" disabled={adding || !newTitle.trim()}>
          <Plus size={15} />
          <span className="hidden sm:inline">Add</span>
        </Button>
      </form>

      <div className="mt-5 space-y-5">
        {board.isEmpty && (
          <div className="rounded-lg border border-dashed border-line px-4 py-6 text-center text-sm text-ink-soft">
            No tasks yet. Write the very next step above — small is good.
          </div>
        )}

        {board.now.length > 0 && (
          <Group label={
            <span className="flex items-center gap-1.5 text-ember-deep">
              <span className="animate-soft-pulse size-1.5 rounded-full bg-ember" />
              Now
            </span>
          }>
            {board.now.map((t) => (
              <TaskRow key={t.id} task={t} onUpdate={onUpdate} onDelete={onDelete} onSelectTask={onSelectTask} />
            ))}
          </Group>
        )}

        {board.next && (
          <Group label="Up next">
            <TaskRow task={board.next} isNext onUpdate={onUpdate} onDelete={onDelete} onSelectTask={onSelectTask} />
          </Group>
        )}

        {board.later.length > 0 && (
          <Group label={`Later · ${board.later.length}`}>
            {board.later.map((t) => (
              <TaskRow key={t.id} task={t} onUpdate={onUpdate} onDelete={onDelete} onSelectTask={onSelectTask} />
            ))}
          </Group>
        )}

        {board.doneCount > 0 && (
          <div>
            <button
              type="button"
              onClick={() => setShowDone((v) => !v)}
              className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-soft transition-colors hover:text-ink"
            >
              <ChevronRight size={13} className={cx("transition-transform", showDone && "rotate-90")} />
              Done · {board.doneCount}
            </button>
            {showDone && (
              <div className="mt-1.5 space-y-0.5">
                {board.done.map((t) => (
                  <TaskRow key={t.id} task={t} onUpdate={onUpdate} onDelete={onDelete} onSelectTask={onSelectTask} />
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function Group({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div>
      <SectionLabel>{label}</SectionLabel>
      <div className="mt-1.5 space-y-0.5">{children}</div>
    </div>
  );
}

function TaskRow({
  task,
  isNext = false,
  onUpdate,
  onDelete,
  onSelectTask,
}: {
  task: Task;
  isNext?: boolean;
  onUpdate: (task: Task, patch: TaskPatch) => Promise<void>;
  onDelete: (task: Task) => Promise<void>;
  onSelectTask?: (task: Task) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(task.title);
  const [busy, setBusy] = useState(false);
  const [newStep, setNewStep] = useState("");

  // Single click opens the notepad; a double-click within the delay renames
  // instead (so the existing double-click-to-edit keeps working).
  const clickTimer = useRef<number | null>(null);
  useEffect(() => () => { if (clickTimer.current !== null) window.clearTimeout(clickTimer.current); }, []);
  const openNotepad = () => {
    if (clickTimer.current !== null) return;
    clickTimer.current = window.setTimeout(() => {
      clickTimer.current = null;
      onSelectTask?.(task);
    }, 250);
  };
  const openNotepadNow = () => {
    if (clickTimer.current !== null) {
      window.clearTimeout(clickTimer.current);
      clickTimer.current = null;
    }
    onSelectTask?.(task);
  };

  const run = async (patch: TaskPatch) => {
    setBusy(true);
    try { await onUpdate(task, patch); } finally { setBusy(false); }
  };

  const startEdit = () => { setDraft(task.title); setEditing(true); };
  const saveEdit = async () => {
    setEditing(false);
    const title = draft.trim();
    if (title && title !== task.title) await run({ title });
  };

  const toggleStep = async (idx: number) => {
    const steps = task.steps.map((s, i) => (i === idx ? { ...s, done: !s.done } : s));
    await run({ steps });
  };
  const addStep = async () => {
    const t = newStep.trim();
    if (!t) return;
    setNewStep("");
    await run({ steps: [...task.steps, { id: `s_${Date.now()}`, title: t, done: false, explanation: "" }] });
  };
  const removeStep = async (idx: number) => {
    const steps = task.steps.filter((_, i) => i !== idx);
    await run({ steps });
  };

  return (
    <div
      className={cx(
        "group rounded-lg px-2 py-1.5 transition-colors hover:bg-ink/[0.03]",
        isNext && "bg-ember/[0.05] ring-1 ring-ember/15",
        busy && "pointer-events-none opacity-60",
      )}
    >
      <div className="flex items-center gap-2.5">
      <button
        type="button"
        title={task.isDone ? "Reopen task" : "Mark done"}
        aria-label={task.isDone ? "Reopen task" : "Mark done"}
        onClick={() => void run({ status: task.isDone ? "todo" : "done" })}
        className={cx(
          "grid size-6 shrink-0 place-items-center rounded-full border-2 transition-colors",
          task.isDone
            ? "border-moss bg-moss text-paper"
            : task.isDoing
              ? "border-ember hover:border-moss"
              : "border-ink/25 hover:border-moss",
        )}
      >
        {task.isDone && <Check size={11} strokeWidth={3.5} />}
        {task.isDoing && <span className="animate-soft-pulse size-2 rounded-full bg-ember" />}
      </button>

      <div className="min-w-0 flex-1">
        {editing ? (
          <Input
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => void saveEdit()}
            onKeyDown={(e) => {
              if (e.key === "Enter") void saveEdit();
              if (e.key === "Escape") setEditing(false);
            }}
            className="h-9 py-1 sm:h-8"
            maxLength={300}
          />
        ) : (
          <button
            type="button"
            onClick={openNotepad}
            onDoubleClick={() => {
              if (clickTimer.current !== null) {
                window.clearTimeout(clickTimer.current);
                clickTimer.current = null;
              }
              startEdit();
            }}
            title="Click for the notepad · double-click to rename"
            className={cx(
              "block w-full truncate text-left text-sm",
              task.isDone ? "text-ink-soft line-through" : "text-ink",
              task.isDoing && "font-medium",
            )}
          >
            {task.title}
          </button>
        )}
        {!editing && task.explanation && (
          <p className="truncate text-[11px] text-ink-soft" title={task.explanation}>
            {task.explanation}
          </p>
        )}
      </div>

      {task.isDoing && (
        <span className="shrink-0 rounded bg-ember/10 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-ember-deep">
          Doing
        </span>
      )}
      {isNext && (
        <span className="shrink-0 rounded bg-ink/[0.06] px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-ink-soft">
          Next
        </span>
      )}

      <div className="flex shrink-0 items-center gap-0.5 opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100">
        <IconButton
          label={task.explanation ? "Open the notepad" : "Open the notepad (add a how-to)"}
          onClick={openNotepadNow}
        >
          <BookOpen size={13} className={task.explanation ? "text-moss" : undefined} />
        </IconButton>
        {task.isTodo && !isNext && (
          <IconButton label="Do this next" onClick={() => void run({ makeNext: true })}>
            <ArrowUp size={13} />
          </IconButton>
        )}
        {task.isTodo && (
          <IconButton label="Start now" onClick={() => void run({ status: "doing" })}>
            <Play size={13} />
          </IconButton>
        )}
        {task.isDoing && (
          <IconButton label="Pause" onClick={() => void run({ status: "todo" })}>
            <Pause size={13} />
          </IconButton>
        )}
        {!task.isDone && (
          <IconButton label="Edit task" onClick={startEdit}>
            <Pencil size={12} />
          </IconButton>
        )}
        <IconButton
          label="Delete task"
          onClick={() => void onDelete(task)}
          className="hover:bg-danger-ink/10 hover:text-danger-ink"
        >
          <Trash2 size={13} />
        </IconButton>
      </div>
      </div>

      {task.steps.length > 0 && (
        <div className="ml-7 mt-1 space-y-0.5">
          {task.steps.map((step, idx) => (
            <div key={step.id} className="group/step flex items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => void toggleStep(idx)}
                className={cx(
                  "grid size-5 shrink-0 place-items-center rounded border transition-colors",
                  step.done ? "border-moss bg-moss text-white" : "border-ink/25 hover:border-moss",
                )}
              >
                {step.done && <Check size={9} strokeWidth={3.5} />}
              </button>
              <span className={cx("min-w-0 flex-1 truncate", step.done && "text-ink-soft line-through")}>
                {step.title}
              </span>
              <button
                type="button"
                onClick={() => void removeStep(idx)}
                className="grid size-7 shrink-0 place-items-center rounded-md text-ink-soft/60 transition-colors hover:bg-danger-ink/10 hover:!text-[#A93B2A] sm:text-ink-soft/0 sm:group-hover/step:text-ink-soft/60"
                aria-label="Remove step"
              >
                <Trash2 size={11} />
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="ml-7 mt-1 flex gap-2">
        <Input
          value={newStep}
          onChange={(e) => setNewStep(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void addStep(); } }}
          placeholder="Add a step…"
          className="h-9 flex-1 py-1 sm:h-7 sm:text-xs"
          maxLength={300}
        />
        <Button variant="ghost" size="sm" onClick={() => void addStep()} disabled={!newStep.trim() || busy}>
          <Plus size={12} />
        </Button>
      </div>
    </div>
  );
}