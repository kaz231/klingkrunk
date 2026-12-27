<script lang="ts">
  import {
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    ChevronLeftIcon,
    ChevronRightIcon,
    CloseIcon,
    SearchIcon,
  } from "$lib/ui";
  import logoUrl from "../../../../resources/logo.jpeg";
  import PendingSpecTasksMenu from "./PendingSpecTasksMenu.svelte";
  import type { PendingSpecTaskItem } from "$lib/features/issue-specs";
  import {
    filterProjects,
    stepSearchResultIndex,
    type SearchableProject,
  } from "$lib/features/projects";
  import { getTitleBarPlatform } from "../titleBarHelpers.js";

  interface Props {
    projects?: readonly SearchableProject[];
    pendingSpecTasks?: readonly PendingSpecTaskItem[];
    canGoBack?: boolean;
    canGoForward?: boolean;
    isMac?: boolean;
    searchShortcutLabel?: string;
    onBack?: () => void;
    onForward?: () => void;
    onSelectProject?: (project: SearchableProject) => void;
    onSelectPendingSpecTask?: (task: PendingSpecTaskItem) => void;
  }

  let {
    projects = [],
    pendingSpecTasks = [],
    canGoBack = false,
    canGoForward = false,
    isMac = false,
    searchShortcutLabel = "",
    onBack,
    onForward,
    onSelectProject,
    onSelectPendingSpecTask,
  }: Props = $props();

  const baseId = $props.id();
  const listboxId = `titlebar-project-search-listbox-${baseId}`;

  let query = $state("");
  let dropdownOpen = $state(false);
  let activeIndex = $state(-1);
  let searchContainerEl = $state<HTMLElement | null>(null);
  let searchInputEl = $state<HTMLInputElement | null>(null);

  const filteredProjects = $derived(filterProjects(projects, query));
  const activeProject = $derived(
    dropdownOpen && activeIndex >= 0 && activeIndex < filteredProjects.length
      ? filteredProjects[activeIndex]
      : null,
  );
  const activeOptionId = $derived(
    activeProject ? getOptionId(activeProject.id) : undefined,
  );

  function getOptionId(projectId: number): string {
    return `titlebar-project-option-${baseId}-${projectId}`;
  }

  $effect(() => {
    if (!dropdownOpen || filteredProjects.length === 0) {
      activeIndex = -1;
      return;
    }
    if (activeIndex < 0 || activeIndex >= filteredProjects.length) {
      activeIndex = 0;
    }
  });

  export function focusProjectSearch(): void {
    dropdownOpen = true;
    searchInputEl?.focus();
    searchInputEl?.select();
  }

  $effect(() => {
    if (!dropdownOpen) return;

    function handleOutsidePointerDown(event: PointerEvent): void {
      if (
        event.target instanceof Node &&
        searchContainerEl?.contains(event.target)
      ) {
        return;
      }
      dropdownOpen = false;
    }

    document.addEventListener("pointerdown", handleOutsidePointerDown);
    return () => {
      document.removeEventListener("pointerdown", handleOutsidePointerDown);
    };
  });

  function handleInputFocus(): void {
    dropdownOpen = true;
  }

  function handleInputChange(
    event: Event & { currentTarget: HTMLInputElement },
  ): void {
    query = event.currentTarget.value;
    dropdownOpen = true;
    activeIndex = 0;
  }

  function clearSearch(): void {
    query = "";
    activeIndex = 0;
    dropdownOpen = true;
    searchInputEl?.focus();
  }

  function handleSelectProject(project: SearchableProject): void {
    if (!project) return;
    dropdownOpen = false;
    query = "";
    activeIndex = -1;
    onSelectProject?.(project);
  }

  function handleInputKeydown(event: KeyboardEvent): void {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      dropdownOpen = true;
      activeIndex = stepSearchResultIndex(
        activeIndex,
        1,
        filteredProjects.length,
      );
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      dropdownOpen = true;
      activeIndex = stepSearchResultIndex(
        activeIndex,
        -1,
        filteredProjects.length,
      );
      return;
    }

    if (event.key === "Enter") {
      if (dropdownOpen && activeProject) {
        event.preventDefault();
        handleSelectProject(activeProject);
      }
      return;
    }

    if (event.key === "Escape") {
      if (dropdownOpen) {
        event.preventDefault();
        dropdownOpen = false;
        return;
      }
      if (query) {
        event.preventDefault();
        query = "";
      }
    }
  }

  function handleContainerFocusOut(event: FocusEvent): void {
    if (
      event.relatedTarget instanceof Node &&
      searchContainerEl?.contains(event.relatedTarget)
    ) {
      return;
    }
    dropdownOpen = false;
  }
</script>

<header
  data-tauri-drag-region
  data-testid="title-bar"
  data-platform={getTitleBarPlatform(isMac)}
  aria-label="Application title bar"
  class="grid h-ui-title-bar shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-ui-4 border-b border-border-subtle bg-surface-base/90 pr-ui-4 select-none {isMac
    ? 'pl-20'
    : 'pl-ui-4'}"
>
  <div data-tauri-drag-region class="flex h-full min-w-0 items-center">
    <div data-tauri-drag-region class="flex min-w-0 items-center gap-ui-2">
      <img
        src={logoUrl}
        alt="KlingKrunk logo"
        class="pointer-events-none size-ui-6 shrink-0 rounded-ui-md object-cover ring-1 ring-border-default/80"
      />
      <span
        class="pointer-events-none truncate text-ui-sm font-semibold tracking-tight text-text-primary"
      >
        KlingKrunk
      </span>
    </div>
  </div>

  <div data-tauri-drag-region class="flex items-center gap-ui-2">
    <div
      class="flex shrink-0 items-center gap-ui-1"
      role="group"
      aria-label="Navigation history"
    >
      <Button
        variant={BUTTON_VARIANT.GHOST}
        size={BUTTON_SIZE.ICON}
        disabled={!canGoBack}
        aria-label="Go back"
        title="Go back"
        onclick={() => onBack?.()}
      >
        <ChevronLeftIcon class="size-4" />
      </Button>
      <Button
        variant={BUTTON_VARIANT.GHOST}
        size={BUTTON_SIZE.ICON}
        disabled={!canGoForward}
        aria-label="Go forward"
        title="Go forward"
        onclick={() => onForward?.()}
      >
        <ChevronRightIcon class="size-4" />
      </Button>
    </div>

    <div
      bind:this={searchContainerEl}
      data-tauri-drag-region="false"
      onfocusout={handleContainerFocusOut}
      class="relative w-64 sm:w-80"
    >
      <div class="relative flex items-center">
        <SearchIcon
          class="pointer-events-none absolute left-ui-2-5 size-ui-3-5 text-text-subtle"
        />
        <input
          bind:this={searchInputEl}
          type="text"
          role="combobox"
          aria-label="Search projects"
          aria-autocomplete="list"
          aria-expanded={dropdownOpen ? "true" : "false"}
          aria-controls={listboxId}
          aria-activedescendant={activeOptionId}
          data-testid="project-search-input"
          placeholder="Search projects..."
          value={query}
          onfocus={handleInputFocus}
          oninput={handleInputChange}
          onkeydown={handleInputKeydown}
          class="h-ui-7 w-full rounded-ui-md border border-border-default bg-surface-canvas pr-16 pl-ui-8 text-ui-xs text-text-primary placeholder-text-subtle transition focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
        />
        {#if query.length > 0}
          <Button
            variant={BUTTON_VARIANT.GHOST}
            size={BUTTON_SIZE.ICON_SM}
            onclick={clearSearch}
            aria-label="Clear project search"
            title="Clear search"
            class="absolute right-ui-1-5 rounded-ui-sm"
          >
            <CloseIcon class="size-ui-3-5" />
          </Button>
        {:else if searchShortcutLabel}
          <kbd
            aria-hidden="true"
            data-testid="project-search-shortcut"
            class="pointer-events-none absolute right-ui-1-5 rounded-ui-sm border border-border-default bg-surface-elevated/80 px-ui-1-5 py-0.5 font-ui-mono text-2xs text-text-muted"
          >
            {searchShortcutLabel}
          </kbd>
        {/if}
      </div>

      {#if dropdownOpen}
        <div
          id={listboxId}
          role="listbox"
          aria-label="Project search results"
          data-testid="project-search-results"
          class="absolute top-full left-0 z-50 mt-ui-1-5 w-full overflow-hidden rounded-ui-lg border border-border-default bg-surface-base py-ui-1 text-text-primary shadow-xl shadow-surface-canvas/70"
        >
          {#if filteredProjects.length === 0}
            <p
              data-testid="project-search-empty"
              class="p-ui-3 text-center text-ui-xs text-text-muted"
            >
              {query.trim() ? "No matching projects" : "No projects added yet"}
            </p>
          {:else}
            <div class="max-h-64 overflow-y-auto">
              {#each filteredProjects as project, index (project.id)}
                {@const isActive = index === activeIndex}
                <button
                  type="button"
                  role="option"
                  id={getOptionId(project.id)}
                  aria-selected={isActive ? "true" : "false"}
                  tabindex="-1"
                  data-testid="project-search-option"
                  data-project-id={project.id}
                  onmouseenter={() => (activeIndex = index)}
                  onclick={() => handleSelectProject(project)}
                  class="flex w-full cursor-pointer flex-col gap-0.5 px-ui-3 py-ui-2 text-left transition focus:outline-none {isActive
                    ? 'bg-accent-subtle text-text-strong'
                    : 'text-text-secondary hover:bg-surface-elevated hover:text-text-strong'}"
                >
                  <span
                    class="truncate text-ui-xs font-medium text-text-strong"
                  >
                    {project.name}
                  </span>
                  <span
                    class="truncate font-ui-mono text-caption text-text-subtle"
                  >
                    {project.path}
                  </span>
                </button>
              {/each}
            </div>
          {/if}
        </div>
      {/if}
    </div>
  </div>

  <div
    data-tauri-drag-region
    class="flex h-full min-w-0 items-center justify-end"
  >
    <PendingSpecTasksMenu
      {pendingSpecTasks}
      onOpen={() => {
        dropdownOpen = false;
      }}
      {onSelectPendingSpecTask}
    />
  </div>
</header>
