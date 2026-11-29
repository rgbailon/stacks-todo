// The app's IPC layer has two faces:
//
//  1. Desktop (Tauri): services.ts calls the real Rust commands.
//  2. Web (browser / checks): services.ts falls back to THIS module — a
//     local backend that mirrors the Rust command semantics command-for-
//     command and persists to localStorage (memory-only under Node, so the
//     check scripts start fresh each run).
//
// Tauri resolves each command argument by the Rust parameter name converted
// to camelCase (#[tauri::command] default). A missing camelCase key rejects
// the call exactly like the real runtime does.
// Keep EXPECTED_KEYS in sync with the Rust signatures in
// src-tauri/src/commands.rs (check:ipc enforces this).

const EXPECTED_KEYS = {
  list_projects: [],
  get_project: ["id"],
  create_project: ["input"],
  update_project: ["id", "patch"],
  delete_project: ["id"],
  create_task: ["projectId", "title"],
  update_task: ["id", "patch"],
  delete_task: ["id"],
  create_note: ["projectId", "input"],
  update_note: ["id", "input"],
  delete_note: ["id"],
  list_ideas: [],
  capture_idea: ["text"],
  delete_idea: ["id"],
  send_idea_to_project: ["ideaId", "projectId"],
  focus: [],
  seed: [],
  start_opencode_server: ["port", "password"],
  stop_opencode_server: [],
  opencode_server_status: [],
};

const STORAGE_KEY = "stacks.webdb.v1";

const now = () => new Date().toISOString();

// ------------------------------------------------------------------ store
let db = null;

function load() {
  if (db) return db;
  db = { seq: 0, projects: [], tasks: [], notes: [], ideas: [] };
  try {
    if (typeof localStorage !== "undefined") {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") db = { ...db, ...parsed };
      }
    }
  } catch {
    // private mode / corrupt payload — start empty
  }
  return db;
}

function save() {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  } catch {
    // quota — keep working in memory
  }
}

function nextId(prefix) {
  load();
  db.seq += 1;
  return `${prefix}_${Date.now().toString(36)}_${db.seq}`;
}

function notFound(what) {
  return new Error(what);
}

// ------------------------------------------------------------------- DTOs
function stats(projectId) {
  const tasks = db.tasks.filter((t) => t.projectId === projectId);
  return {
    total: tasks.length,
    done: tasks.filter((t) => t.status === "done").length,
    doing: tasks.filter((t) => t.status === "doing").length,
    notes: db.notes.filter((n) => n.projectId === projectId).length,
  };
}

function projectDto(p) {
  return {
    id: p.id,
    title: p.title,
    description: p.description,
    category: p.category,
    palette: p.palette,
    icon: p.icon,
    status: p.status,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    lastOpenedAt: p.lastOpenedAt,
    stats: stats(p.id),
  };
}

function taskDto(t) {
  return {
    id: t.id,
    projectId: t.projectId,
    title: t.title,
    status: t.status,
    position: t.position,
    createdAt: t.createdAt,
    completedAt: t.completedAt,
    steps: t.steps ?? [],
    explanation: t.explanation ?? "",
    noteId: t.noteId ?? null,
  };
}

function noteDto(n) {
  return {
    id: n.id,
    projectId: n.projectId,
    title: n.title,
    content: n.content,
    pinned: n.pinned,
    createdAt: n.createdAt,
    updatedAt: n.updatedAt,
  };
}

function ideaDto(i) {
  return { id: i.id, text: i.text, createdAt: i.createdAt };
}

function touchProject(id) {
  const p = db.projects.find((x) => x.id === id);
  if (p) p.updatedAt = now();
  return p;
}

// --------------------------------------------------------------- commands
export async function invoke(cmd, args = {}) {
  const expected = EXPECTED_KEYS[cmd];
  if (!expected) throw new Error(`unknown command: ${cmd}`);
  const missing = expected.filter((k) => !(k in (args ?? {})));
  if (missing.length) {
    throw new Error(
      `invalid args \`${missing[0]}\` for command \`${cmd}\`: missing key \`${missing[0]}\``,
    );
  }
  load();
  switch (cmd) {
    // ---------------------------------------------------------- projects
    case "list_projects":
      return [...db.projects]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map(projectDto);

    case "get_project": {
      const p = db.projects.find((x) => x.id === args.id);
      if (!p) throw notFound("not found");
      p.lastOpenedAt = now();
      save();
      const tasks = db.tasks
        .filter((t) => t.projectId === p.id)
        .sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt))
        .map(taskDto);
      const notes = db.notes
        .filter((n) => n.projectId === p.id)
        .sort(
          (a, b) =>
            Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt),
        )
        .map(noteDto);
      return { project: projectDto(p), tasks, notes };
    }

    case "create_project": {
      const input = args.input ?? {};
      const t = now();
      const p = {
        id: nextId("p"),
        title: input.title ?? "Untitled project",
        description: input.description ?? "",
        category: input.category ?? "development",
        palette: input.palette ?? "ember",
        icon: input.icon ?? "🚀",
        status: input.status ?? "active",
        createdAt: t,
        updatedAt: t,
        lastOpenedAt: null,
      };
      db.projects.push(p);
      save();
      return projectDto(p);
    }

    case "update_project": {
      const p = db.projects.find((x) => x.id === args.id);
      if (!p) throw notFound("not found");
      const patch = args.patch ?? {};
      for (const key of ["title", "description", "category", "palette", "icon", "status"]) {
        if (patch[key] != null) p[key] = patch[key];
      }
      p.updatedAt = now();
      save();
      return projectDto(p);
    }

    case "delete_project": {
      const before = db.projects.length;
      db.projects = db.projects.filter((x) => x.id !== args.id);
      db.tasks = db.tasks.filter((t) => t.projectId !== args.id);
      db.notes = db.notes.filter((n) => n.projectId !== args.id);
      save();
      return db.projects.length < before;
    }

    // ------------------------------------------------------------- tasks
    case "create_task": {
      const project = db.projects.find((x) => x.id === args.projectId);
      if (!project) return null; // Rust: Ok(None)
      const positions = db.tasks.filter((t) => t.projectId === project.id).map((t) => t.position);
      const task = {
        id: nextId("t"),
        projectId: project.id,
        title: args.title,
        status: "todo",
        position: positions.length ? Math.max(...positions) + 1 : 1,
        createdAt: now(),
        completedAt: null,
        steps: Array.isArray(args.steps) ? args.steps : [],
        explanation: typeof args.explanation === "string" ? args.explanation : "",
        noteId: null,
      };
      db.tasks.push(task);
      touchProject(project.id);
      save();
      return taskDto(task);
    }

    case "update_task": {
      const t = db.tasks.find((x) => x.id === args.id);
      if (!t) throw notFound("not found");
      const patch = args.patch ?? {};
      if (patch.title != null) t.title = patch.title;
      if (patch.status != null) {
        t.status = patch.status;
        t.completedAt = patch.status === "done" ? now() : null;
      }
      if (Array.isArray(patch.steps)) t.steps = patch.steps;
      if (patch.explanation != null) t.explanation = patch.explanation;
      if (patch.noteId != null) t.noteId = patch.noteId === "" ? null : patch.noteId;
      if (patch.makeNext === true) {
        const siblings = db.tasks.filter(
          (x) => x.projectId === t.projectId && x.id !== t.id,
        );
        const todos = siblings.filter((x) => x.status === "todo").map((x) => x.position);
        const floor = todos.length
          ? Math.min(...todos)
          : Math.min(...siblings.map((x) => x.position), t.position + 1);
        t.position = floor - 1;
      }
      touchProject(t.projectId);
      save();
      return taskDto(t);
    }

    case "delete_task": {
      const t = db.tasks.find((x) => x.id === args.id);
      if (!t) return false;
      db.tasks = db.tasks.filter((x) => x.id !== args.id);
      touchProject(t.projectId);
      save();
      return true;
    }

    // ------------------------------------------------------------- notes
    case "create_note": {
      if (!db.projects.find((x) => x.id === args.projectId)) throw notFound("project not found");
      const input = args.input ?? {};
      const t = now();
      const note = {
        id: nextId("n"),
        projectId: args.projectId,
        title: input.title?.trim() || "Untitled note",
        content: input.content ?? "",
        pinned: input.pinned === true,
        createdAt: t,
        updatedAt: t,
      };
      db.notes.push(note);
      touchProject(note.projectId);
      save();
      return noteDto(note);
    }

    case "update_note": {
      const n = db.notes.find((x) => x.id === args.id);
      if (!n) throw notFound("not found");
      const input = args.input ?? {};
      if (input.title != null) n.title = input.title.trim() || "Untitled note";
      if (input.content != null) n.content = input.content;
      if (input.pinned != null) n.pinned = input.pinned === true;
      n.updatedAt = now();
      touchProject(n.projectId);
      save();
      return noteDto(n);
    }

    case "delete_note": {
      const n = db.notes.find((x) => x.id === args.id);
      if (!n) return false;
      db.notes = db.notes.filter((x) => x.id !== args.id);
      touchProject(n.projectId);
      save();
      return true;
    }

    // ------------------------------------------------------------- ideas
    case "list_ideas":
      return [...db.ideas]
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map(ideaDto);

    case "capture_idea": {
      const idea = { id: nextId("i"), text: args.text, createdAt: now() };
      db.ideas.push(idea);
      save();
      return ideaDto(idea);
    }

    case "delete_idea": {
      const before = db.ideas.length;
      db.ideas = db.ideas.filter((x) => x.id !== args.id);
      save();
      return db.ideas.length < before;
    }

    case "send_idea_to_project": {
      const idea = db.ideas.find((x) => x.id === args.ideaId);
      if (!idea) throw notFound("not found");
      if (!db.projects.find((x) => x.id === args.projectId)) {
        throw notFound("project not found");
      }
      const firstLine = idea.text.trim().split("\n")[0] ?? "";
      const title = (firstLine || "Captured idea").slice(0, 80);
      const t = now();
      const note = {
        id: nextId("n"),
        projectId: args.projectId,
        title,
        content: idea.text,
        pinned: false,
        createdAt: t,
        updatedAt: t,
      };
      db.notes.push(note);
      db.ideas = db.ideas.filter((x) => x.id !== args.ideaId);
      touchProject(args.projectId);
      save();
      return noteDto(note);
    }

    // ------------------------------------------------------------- focus
    case "focus": {
      const active = [...db.projects]
        .filter((p) => p.status === "active")
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      const doing = [];
      const onDeck = [];
      for (const p of active) {
        const list = db.tasks
          .filter((t) => t.projectId === p.id)
          .sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt));
        const project = {
          id: p.id,
          title: p.title,
          palette: p.palette,
          icon: p.icon,
          category: p.category,
        };
        for (const t of list) {
          if (t.status === "doing") doing.push({ task: taskDto(t), project });
        }
        const next = list.find((t) => t.status === "todo");
        if (next) onDeck.push({ task: taskDto(next), project });
      }
      return { doing, onDeck };
    }

    case "seed":
      // The UI never seeds; the desktop DB seeds itself when empty.
      return { seeded: false };

    // ------------------------------------------- opencode server (Tauri)
    case "start_opencode_server":
      return `started opencode on port ${args.port}`;
    case "stop_opencode_server":
      return null;
    case "opencode_server_status":
      return false;

    default:
      throw new Error(`unknown command: ${cmd}`);
  }
}
