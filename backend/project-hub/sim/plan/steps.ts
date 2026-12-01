/**
 * What a person intends to do. Targets are described ("my task", "an urgent one") and chosen when the
 * step runs, because the data may have changed since the plan was made.
 */
export type TaskSelector = 'mine' | 'urgent' | 'recent' | 'any' | { taskId: string };
export type ProjectSelector = 'focus' | 'other' | 'recent' | { projectId: string };

type Intent =
    | { do: 'dashboard' }
    | { do: 'filter'; project: ProjectSelector | 'all' }
    | { do: 'hover_urgent'; count: number }
    | { do: 'open_attention_row'; task: TaskSelector }
    | { do: 'attention_all'; pages: number; open: boolean }
    | { do: 'projects' }
    | { do: 'open_project'; project: ProjectSelector }
    | { do: 'page'; to: number | 'next' }
    | { do: 'sort'; column: 'status' | 'priority'; clicks: 1 | 2 | 3 }
    | { do: 'open_task'; task: TaskSelector }
    | { do: 'edit_task'; task: TaskSelector; field: 'status' | 'priority' | 'assignee'; via: 'panel' | 'row' }
    | { do: 'create_task' }
    | { do: 'attach' }
    | { do: 'create_project' }
    | { do: 'members' }
    | { do: 'invitations' }
    | { do: 'invite' }
    | { do: 'rename_org' }
    | { do: 'settings' }
    | { do: 'profile' }
    | { do: 'switch_org'; to: number | 'other' | 'back' }
    | { do: 'wrong_turn' }
    | { do: 'leave'; logout: boolean };

export type SimStep = Intent & {
    /** An unplanned detour, not part of what the person came to do. */
    offScript?: true;
};
