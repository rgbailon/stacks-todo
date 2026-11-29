/**
 * TaskNotepad — opens when a task is clicked.
 * Holds everything about doing the task in one place: the how-to
 * explanation and per-step explanations (kept out of the task rows), plus
 * the note linked from the Notes section. Notes themselves are only ever
 * created in the Notes section — this panel links and edits them.
 */
"use client";

import { Check, ChevronDown, Link2, StickyNote, Unlink } from "lucide-react";
import { useState } from "react";
import { NoteEditor } from "@/components/notes";
import { Button, Modal, SectionLabel, Select, Textarea } from "@/components/ui";
import { Markdown } from "@/lib/markdown";
import type { Task } from "@/lib/models";
import type { NoteDTO, NoteInput, TaskPatch } from "@/lib/types";
import { cx } from "@/lib/utils";

export function TaskNotepad({
  task,
  notes,
  onClose,
  onUpdateTask,
  onUpdateNote,
  onDeleteNote,
}: {
  task: Task;
  /** All notes in this project — the linked one is shown, the rest can be linked. */
  notes: NoteDTO[];
  onClose: () => void;
  onUpdateTask: (patch: TaskPatch) => Promise<void>;
  onUpdateNote: (id: string, patch: NoteInput) => Promise<NoteDTO>;
  onDeleteNote: (id: string) => Promise<void>;
}) {
  const [how, setHow] = useState(task.explanation);
  const [stepDrafts, setStepDrafts] = useState<Record<string, string>>(() =>
    Object.fromEntries(task.steps.map((s) => [s.id, s.explanation])),
  );
  const [savingHow, setSavingHow] = useState(false);
  const [savingStepId, setSavingStepId] = useState<string | null>(null);
  // Accordion: one step open at a time so the notepad stays short.
  const [openStepId, setOpenStepId] = useState<string | null>(null);
  const [linkPick, setLinkPick] = useState("");
  const [editorFor, setEditorFor] = useState<NoteDTO | null>(null);

  const linked = task.noteId ? (notes.find((n) => n.id === task.noteId) ?? null) : null;
  const dangling = Boolean(task.noteId) && linked === null;
  const linkable = notes.filter((n) => n.id !== task.noteId);

  const howDirty = how.trim() !== task.explanation;

  const saveHow = async () => {
    if (savingHow || !howDirty) return;
    setSavingHow(true);
    try {
      await onUpdateTask({ explanation: how.trim() });
    } finally {
      setSavingHow(false);
    }
  };

  const saveStep = async (stepId: string) => {
    const step = task.steps.find((s) => s.id === stepId);
    if (!step || savingStepId) return;
    const explanation = (stepDrafts[stepId] ?? "").trim();
    if (explanation === step.explanation) return;
    setSavingStepId(stepId);
    try {
      await onUpdateTask({
        steps: task.steps.map((s) => (s.id === stepId ? { ...s, explanation } : s)),
      });
    } finally {
      setSavingStepId(null);
    }
  };

  return (
    <>
      <Modal
        open
        onClose={onClose}
        size="lg"
        title={
          <span className="flex min-w-0 items-center gap-2">
            <StickyNote size={16} className="shrink-0 text-ink-soft" />
            <span className="truncate">Notepad · {task.title}</span>
          </span>
        }
      >
        <div className="space-y-5">
          <p className="text-[11px] font-medium uppercase tracking-wide text-ink-soft">
            {task.isDone ? "done" : task.isDoing ? "doing" : "todo"} · {task.steps.length} step
            {task.steps.length === 1 ? "" : "s"}
          </p>

          {/* ---------------------------------------------- how-to (task) */}
          <section>
            <SectionLabel>How to do this task</SectionLabel>
            <Textarea
              value={how}
              onChange={(e) => setHow(e.target.value)}
              placeholder="The actions in order — commands to run, files to touch, checks to make — and what done looks like."
              className="mt-1.5 min-h-32 text-sm"
              maxLength={20000}
            />
            <div className="mt-1.5 flex items-center justify-between gap-2">
              <span className="text-[10px] text-ink-soft/70">{how.length}/20000</span>
              <Button size="sm" disabled={savingHow || !howDirty} onClick={() => void saveHow()}>
                {savingHow ? "Saving…" : "Save how-to"}
              </Button>
            </div>
          </section>

          {/* ------------------------------------------- step explanations */}
          {task.steps.length > 0 && (
            <section>
              <SectionLabel className="flex items-center justify-between gap-2">
                <span>Step explanations</span>
                <span className="text-[10px] font-normal normal-case tracking-normal text-ink-soft/70">
                  {task.steps.filter((s) => s.explanation.trim()).length}/{task.steps.length} explained
                </span>
              </SectionLabel>
              <div className="mt-1.5 divide-y divide-line overflow-hidden rounded-xl border border-line">
                {task.steps.map((step, i) => {
                  const open = openStepId === step.id;
                  const draft = stepDrafts[step.id] ?? "";
                  const dirty = draft.trim() !== step.explanation;
                  return (
                    <div key={step.id}>
                      <button
                        type="button"
                        aria-expanded={open}
                        onClick={() => setOpenStepId(open ? null : step.id)}
                        className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left transition-colors hover:bg-ink/[0.03]"
                      >
                        <span
                          className={cx(
                            "grid size-5 shrink-0 place-items-center rounded-full border text-[9px] font-bold",
                            step.done ? "border-moss bg-moss text-white" : "border-ink/25 text-ink-soft",
                          )}
                        >
                          {i + 1}
                        </span>
                        <span
                          className={cx(
                            "min-w-0 flex-1 truncate text-sm",
                            step.done ? "text-ink-soft line-through" : "text-ink",
                          )}
                        >
                          {step.title}
                        </span>
                        {step.explanation.trim() ? (
                          <Check size={13} className="shrink-0 text-moss" aria-label="Explained" />
                        ) : (
                          <span className="shrink-0 text-[10px] font-medium text-ember-deep">add how-to</span>
                        )}
                        <ChevronDown
                          size={15}
                          className={cx("shrink-0 text-ink-soft transition-transform", open && "rotate-180")}
                        />
                      </button>
                      {open && (
                        <div className="border-t border-line bg-card/60 px-3 pb-3 pt-2.5">
                          <Textarea
                            value={draft}
                            onChange={(e) => setStepDrafts((m) => ({ ...m, [step.id]: e.target.value }))}
                            placeholder="How to perform this step — the actions in order and what done looks like."
                            className="min-h-20 text-sm"
                            maxLength={20000}
                          />
                          <div className="mt-1.5 flex items-center justify-between gap-2">
                            <span className="text-[10px] text-ink-soft/70">{draft.length}/20000</span>
                            <Button
                              size="sm"
                              disabled={savingStepId === step.id || !dirty}
                              onClick={() => void saveStep(step.id)}
                            >
                              {savingStepId === step.id ? "Saving…" : "Save step"}
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* ------------------------------------------------- linked note */}
          <section>
            <SectionLabel>Linked note</SectionLabel>
            {linked ? (
              <div className="mt-1.5 rounded-xl border border-line bg-card p-3.5">
                <div className="flex items-center gap-2">
                  <h3 className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">{linked.title}</h3>
                  <Button variant="soft" size="sm" onClick={() => setEditorFor(linked)}>
                    Open
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => void onUpdateTask({ noteId: "" })}>
                    <Unlink size={13} /> Unlink
                  </Button>
                </div>
                <div className="mt-2 line-clamp-4 text-xs leading-relaxed text-ink-soft">
                  <Markdown text={linked.content || "*Empty note*"} />
                </div>
              </div>
            ) : (
              <div className="mt-1.5 rounded-xl border border-dashed border-line p-3.5">
                {dangling && (
                  <p className="mb-2 text-xs text-ink-soft">
                    The linked note was deleted.{" "}
                    <button
                      type="button"
                      className="font-medium text-ember-deep underline-offset-2 hover:underline"
                      onClick={() => void onUpdateTask({ noteId: "" })}
                    >
                      Clear the link
                    </button>
                  </p>
                )}
                {linkable.length > 0 ? (
                  <div className="flex items-center gap-2">
                    <Select
                      value={linkPick}
                      onChange={(e) => setLinkPick(e.target.value)}
                      className="h-9 min-w-0 flex-1 text-xs"
                    >
                      <option value="">Choose a note from the Notes section…</option>
                      {linkable.map((n) => (
                        <option key={n.id} value={n.id}>
                          {n.title}
                        </option>
                      ))}
                    </Select>
                    <Button
                      size="sm"
                      className="shrink-0"
                      disabled={!linkPick}
                      onClick={() => {
                        const id = linkPick;
                        setLinkPick("");
                        void onUpdateTask({ noteId: id });
                      }}
                    >
                      <Link2 size={13} /> Link
                    </Button>
                  </div>
                ) : (
                  !dangling && (
                    <p className="text-xs leading-relaxed text-ink-soft">
                      No notes in this project yet — write one in the{" "}
                      <span className="font-medium text-ink">Notes</span> section, then link it here.
                    </p>
                  )
                )}
              </div>
            )}
          </section>
        </div>
      </Modal>

      {editorFor && (
        <NoteEditor
          note={editorFor}
          onClose={() => setEditorFor(null)}
          onCreate={async () => {
            throw new Error("not used: the notepad only edits existing notes");
          }}
          onUpdate={onUpdateNote}
          onDelete={onDeleteNote}
        />
      )}
    </>
  );
}
