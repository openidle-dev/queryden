import { useState, useEffect, useCallback, useRef, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { X, Settings, Database, Play, Monitor, Keyboard, Zap, Trash2, Search, Import, Edit2, Copy, HardDrive, Shield, AlertTriangle, CheckCircle, AlertCircle, Download, Terminal, RefreshCw } from "lucide-react";
import { useSettings } from "../../store/settingsStore";
import { useKeymap, defaultKeymaps, useLiveTemplates } from "../../store/keymapStore";
import { useAI, AIProvider } from "../../store/aiStore";
import { useCliStore } from "../../store/cliStore";
import { Sparkles, Bot, Check, Globe, Loader2 } from "lucide-react";
import { listModels, providerNeedsApiKey, type AIModel } from "../../lib/ai";
import { VaultCredential } from "../../contexts/ConnectionContext";
import { useConnections } from "../../contexts/useConnections";
import { useVault } from "../../store/vaultStore";
import { useConfirmDialog } from "../ui/ConfirmDialog";
import { PasswordInput } from "../ui/PasswordInput";
import { Button } from "../ui/Button";
import { IconButton } from "../ui/IconButton";
import { Select } from "../ui/Select";
import { EDITOR_COLOR_SCHEME_OPTIONS, THEME_OPTIONS, isAppTheme, isEditorColorScheme, type ThemeSetting } from "../../config/themes";
import { AUTO_SAVE_DIR_PICKER } from "../../utils/autoSavePath";

const resolveThemeOption = (value: string): ThemeSetting => (value === "system" || isAppTheme(value) ? value : "dark");

type SettingsCategory = "appearance" | "sqlCompletion" | "queryExecution" | "explorer" | "keymap" | "templates" | "importExport" | "ai" | "copyTransfer" | "permissions" | "vault" | "updates" | "autoSave" | "cliTools";

interface SettingsDialogProps {
  isOpen: boolean;
  onClose: () => void;
}

const categories: { id: SettingsCategory; label: string; icon: any; keywords: string[] }[] = [
  { id: "appearance", label: "Appearance", icon: Monitor, keywords: ["theme", "dark", "light", "darcula", "one dark", "vivid", "blue", "color scheme", "syntax", "compact", "font", "size", "indent", "appearance", "widescreen", "guides", "editor font", "table font"] },
  { id: "keymap", label: "Keymap", icon: Keyboard, keywords: ["shortcut", "keyboard", "hotkey", "binding", "preset", "keymap", "shortcuts", "actions"] },
  { id: "sqlCompletion", label: "SQL Code Completion", icon: Zap, keywords: ["completion", "suggest", "alias", "case", "join", "sql", "qualify", "objects", "keyword case", "foreign keys"] },
  { id: "queryExecution", label: "Query Execution", icon: Play, keywords: ["enter", "max rows", "commit", "prefetch", "execute", "run", "auto-commit", "inline", "results"] },
  { id: "explorer", label: "Database Explorer", icon: Database, keywords: ["view", "function", "trigger", "index", "constraint", "schema", "namespace", "tree", "explorer", "foreign tables", "foreign data wrapper", "fdw", "foreign server", "user mapping", "empty groups", "startup", "reconnect", "reopen", "restore", "session", "connection", "launch", "open"] },
  { id: "copyTransfer", label: "Copy/Transfer", icon: Copy, keywords: ["copy", "transfer", "merge", "schema", "data", "method", "batch size", "parallel", "threads", "compression", "logging", "pg_dump"] },
  { id: "permissions", label: "Permissions & Rules", icon: Shield, keywords: ["drop", "truncate", "delete", "warn", "bypass", "rules", "safety", "guru", "dangerous"] },
  { id: "ai", label: "AI Assistant", icon: Sparkles, keywords: ["ai", "assistant", "openai", "gemini", "anthropic", "claude", "gpt", "llm", "api", "key", "model", "models", "endpoint", "local", "ollama", "lm studio"] },
  { id: "importExport", label: "Import/Export", icon: Import, keywords: ["import", "export", "csv", "json", "sql", "tsv", "xml", "html", "delimiter", "headers", "null", "quote"] },
  { id: "vault", label: "Credential Vault", icon: Shield, keywords: ["vault", "security", "credentials", "password", "username", "encryption", "master", "profiles"] },
  { id: "updates", label: "Updates", icon: Download, keywords: ["update", "updates", "beta", "channel", "stable", "release", "version", "auto-update", "prerelease"] },
  { id: "autoSave", label: "Auto Save", icon: HardDrive, keywords: ["auto-save", "autosave", "save", "interval", "recovery", "backup", "persist", "crash"] },
  { id: "cliTools", label: "CLI Tools", icon: Terminal, keywords: ["cli", "psql", "mysql", "mongo", "mongosh", "download", "tools", "binary", "cache"] },
];

export function SettingsDialog({ isOpen, onClose }: SettingsDialogProps) {
  const [activeCategory, setActiveCategory] = useState<SettingsCategory>("appearance");
  const [searchTerm, setSearchTerm] = useState("");
  const settings = useSettings();
  const keymap = useKeymap();

  const filteredCategories = categories.filter(cat => {
    if (!searchTerm) return true;
    const term = searchTerm.toLowerCase();
    return cat.label.toLowerCase().includes(term) || cat.keywords.some(k => k.toLowerCase().includes(term));
  });

  // Auto-switch to first result if current category is no longer visible
  useEffect(() => {
    if (searchTerm && filteredCategories.length > 0 && !filteredCategories.find(c => c.id === activeCategory)) {
      setActiveCategory(filteredCategories[0].id);
    }
  }, [searchTerm, filteredCategories, activeCategory]);

  useEffect(() => {
    if (!isOpen) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleEsc);
    return () => window.removeEventListener("keydown", handleEsc);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50">
      <div className="bg-[var(--surface-elevated)] border border-[var(--neutral-6)] rounded-lg shadow-2xl w-[880px] h-[640px] flex" style={{ overflow: 'visible' }}>
        {/* Left Sidebar */}
        <div className="w-52 border-r border-[var(--neutral-6)] bg-[var(--surface-panel)] flex flex-col shrink-0 rounded-l-lg">
          <div className="h-12 px-4 border-b border-[var(--neutral-6)] flex items-center shrink-0">
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <Settings className="w-4 h-4" />
              Settings
            </h2>
          </div>

          {/* Search */}
          <div className="p-2 border-b border-[var(--neutral-6)]">
            <div className="relative">
              <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--neutral-11)]" />
              <input
                type="text"
                placeholder="Search..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-7 pr-2 py-1.5 text-xs rounded bg-[var(--surface-base)] border border-[var(--neutral-6)] outline-none focus:border-[var(--accent-8)] text-[var(--neutral-12)] placeholder:text-[var(--neutral-9)]"
              />
            </div>
          </div>

          {/* Categories */}
          <div className="flex-1 overflow-y-auto py-0.5">
            {filteredCategories.map((cat) => (
              <button
                key={cat.id}
                onClick={() => setActiveCategory(cat.id)}
                className={`w-full flex items-center gap-2 px-3 py-1.5 text-xs text-left transition-colors cursor-pointer ${
                  activeCategory === cat.id
                    ? "bg-[var(--accent-3)] text-[var(--accent-11)]"
                    : "hover:bg-[var(--neutral-4)] text-[var(--neutral-11)]"
                }`}
              >
                <cat.icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{cat.label}</span>
              </button>
            ))}
            {filteredCategories.length === 0 && (
              <div className="p-4 text-center">
                <p className="text-xs text-[var(--neutral-11)] italic">No settings found for "{searchTerm}"</p>
              </div>
            )}
          </div>
        </div>

        {/* Right Content */}
        <div className="flex-1 flex flex-col min-w-0">
          {/* Header */}
          <div className="h-12 px-4 flex items-center justify-between border-b border-[var(--neutral-6)]">
            <h3 className="text-sm font-semibold">
              {categories.find((c) => c.id === activeCategory)?.label}
            </h3>
            <IconButton icon={<X />} label="Close" size="sm" variant="ghost" onClick={onClose} />
          </div>

          {/* Settings Content */}
          <div className="flex-1 overflow-y-auto px-5 py-4">
            {activeCategory === "appearance" && <AppearanceSettings />}
            {activeCategory === "keymap" && <KeymapSettings />}
            {activeCategory === "sqlCompletion" && <SQLCompletionSettings />}
            {activeCategory === "queryExecution" && <QueryExecutionSettings />}
            {activeCategory === "explorer" && <ExplorerSettings />}
            {activeCategory === "templates" && <LiveTemplatesSettings />}
            {activeCategory === "importExport" && <ImportExportSettings />}
            {activeCategory === "ai" && <AISettings />}
            {activeCategory === "copyTransfer" && <CopyTransferSettings />}
            {activeCategory === "permissions" && <PermissionsSettings />}
            {activeCategory === "vault" && <VaultCredentialsSettings />}
            {activeCategory === "updates" && <UpdatesSettings />}
            {activeCategory === "autoSave" && <AutoSaveSettings />}
            {activeCategory === "cliTools" && <CliToolsSettings />}
          </div>

          {/* Footer */}
          <div className="px-4 py-2 border-t border-[var(--neutral-6)] flex justify-between items-center shrink-0">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                settings.resetSettings();
                keymap.setPreset("default");
              }}
              className="text-[var(--danger-11)] hover:bg-[var(--danger-3)] hover:text-[var(--danger-11)]"
            >
              Reset All to Defaults
            </Button>
            <div className="flex gap-2">
              <Button variant="ghost" size="sm" onClick={onClose}>
                Cancel
              </Button>
              <Button variant="primary" size="sm" onClick={onClose}>
                OK
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function AppearanceSettings() {
  const settings = useSettings();

  return (
    <div className="space-y-5">
      <div>
        <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--neutral-11)] mb-3">Theme & Layout</h4>
        <div className="space-y-4">
          <Select
            label="Theme"
            value={settings.theme}
            onValueChange={(v) => settings.setSetting("theme", resolveThemeOption(v))}
            options={[...THEME_OPTIONS]}
          />

          <div>
            <Select
              label="Editor color scheme"
              value={isEditorColorScheme(settings.editorColorScheme) ? settings.editorColorScheme : "match"}
              onValueChange={(v) => settings.setSetting("editorColorScheme", isEditorColorScheme(v) ? v : "match")}
              options={[...EDITOR_COLOR_SCHEME_OPTIONS]}
            />
            <p className="text-[10px] text-[var(--neutral-11)] mt-1 opacity-60">SQL syntax colors. "Match theme" switches with the theme above, like DataGrip.</p>
          </div>

          <ToggleOption
            label="Compact mode"
            description="Reduced heights for toolbars and headers"
            checked={settings.compactMode}
            onChange={(checked) => settings.setSetting("compactMode", checked)}
          />

          <ToggleOption
            label="Show indent guides"
            description="Display vertical lines in tree views"
            checked={settings.showTreeIndentGuides}
            onChange={(checked) => settings.setSetting("showTreeIndentGuides", checked)}
          />

          <ToggleOption
            label="Widescreen layout"
            description="Optimize for wide-screen monitors"
            checked={settings.widescreenLayout}
            onChange={(checked) => settings.setSetting("widescreenLayout", checked)}
          />
        </div>
      </div>

      <div className="border-t border-[var(--neutral-6)] pt-4">
        <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--neutral-11)] mb-3">Editor Font</h4>
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-medium mb-1.5">Editor & Table Font Size</label>
            <div className="flex items-center gap-3">
              <input
                type="number"
                value={settings.editorFontSize}
                onChange={(e) => settings.setSetting("editorFontSize", parseInt(e.target.value) || 12)}
                className="w-20 px-2 py-1.5 text-sm rounded bg-[var(--surface-base)] border border-[var(--neutral-6)] outline-none focus:border-[var(--accent-8)]"
                min={8}
                max={32}
              />
              <span className="text-xs text-[var(--neutral-11)]">px</span>
            </div>
            <p className="text-[10px] text-[var(--neutral-11)] mt-1 opacity-60">Affects both the SQL editor and the results data table.</p>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1.5">Editor Font Family</label>
            <Select
              value={settings.editorFontFamily || "JetBrains Mono"}
              onValueChange={(v) => settings.setSetting("editorFontFamily", v)}
              options={[
                { label: "JetBrains Mono", value: "JetBrains Mono" },
                { label: "Fira Code", value: "Fira Code" },
                { label: "Cascadia Code", value: "Cascadia Code" },
                { label: "Source Code Pro", value: "Source Code Pro" },
                { label: "System Monospace", value: "monospace" },
              ]}
            />
            <p className="text-[10px] text-[var(--neutral-11)] mt-1 opacity-60">Applies to the SQL editor only.</p>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1.5">Tab Size</label>
            <div className="flex items-center gap-3">
              <input
                type="number"
                value={settings.editorTabSize || 2}
                onChange={(e) => settings.setSetting("editorTabSize", Math.max(1, Math.min(8, parseInt(e.target.value) || 2)))}
                className="w-20 px-2 py-1.5 text-sm rounded bg-[var(--surface-base)] border border-[var(--neutral-6)] outline-none focus:border-[var(--accent-8)]"
                min={1}
                max={8}
              />
              <span className="text-xs text-[var(--neutral-11)]">spaces</span>
            </div>
          </div>

          <ToggleOption
            label="Show line numbers"
            description="Display line numbers in the SQL editor gutter"
            checked={settings.editorLineNumbers ?? true}
            onChange={(checked) => settings.setSetting("editorLineNumbers", checked)}
          />

          <ToggleOption
            label="Word wrap"
            description="Wrap long lines instead of horizontal scrolling"
            checked={settings.editorWordWrap ?? false}
            onChange={(checked) => settings.setSetting("editorWordWrap", checked)}
          />

          <ToggleOption
            label="Minimap"
            description="Show code overview minimap in the editor"
            checked={settings.editorMinimap ?? false}
            onChange={(checked) => settings.setSetting("editorMinimap", checked)}
          />
        </div>
      </div>
    </div>
  );
}

function KeymapSettings() {
  const keymap = useKeymap();
  const [selectedPreset, setSelectedPreset] = useState(keymap.activePreset);

  const handlePresetChange = (presetId: string) => {
    setSelectedPreset(presetId);
    keymap.setPreset(presetId);
  };

  return (
    <div className="space-y-5">
      {/* Keymap Preset */}
      <div>
        <label className="block text-xs font-medium mb-2">Keymap Preset</label>
        <Select
          value={selectedPreset}
          onValueChange={(v) => handlePresetChange(v)}
          options={defaultKeymaps.map((preset) => ({ label: preset.name, value: preset.id }))}
        />
      </div>

      {/* Common Shortcuts */}
      <div>
        <label className="block text-xs font-medium mb-2">Key Bindings</label>
        <div className="space-y-2 bg-[var(--surface-base)] rounded border border-[var(--neutral-6)] p-3 max-h-60 overflow-y-auto">
          {Object.entries(defaultKeymaps.find(p => p.id === selectedPreset)?.actions || {}).map(([action, shortcut]) => (
            <div key={action} className="flex items-center justify-between text-sm">
              <span className="capitalize">{action.replace(/([A-Z])/g, ' $1').trim()}</span>
              <kbd className="px-2 py-0.5 bg-[var(--surface-panel)] border border-[var(--neutral-6)] rounded text-xs font-mono">
                {shortcut || "—"}
              </kbd>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function SQLCompletionSettings() {
  const settings = useSettings();

  return (
    <div className="space-y-5">
      {/* Suggest Objects From */}
      <div>
        <label className="block text-xs font-medium mb-2">Suggest objects from</label>
        <Select
          value={settings.suggestObjectsFrom}
          onValueChange={(v) => settings.setSetting("suggestObjectsFrom", v as any)}
          options={[
            { label: "Current schema only", value: "currentScope" },
            { label: "All available schemas", value: "allSchemas" },
          ]}
        />
        <p className="text-xs text-[var(--neutral-11)] mt-1">Which schemas to suggest objects from</p>
      </div>

      {/* Qualify Objects */}
      <div>
        <label className="block text-xs font-medium mb-2">Qualify objects</label>
        <Select
          value={settings.qualifyObjects}
          onValueChange={(v) => settings.setSetting("qualifyObjects", v as any)}
          options={[
            { label: "On collisions", value: "onCollisions" },
            { label: "Always", value: "always" },
            { label: "Never", value: "never" },
          ]}
        />
      </div>

      {/* JOIN Completion */}
      <ToggleOption
        label="JOIN completion"
        description="Auto-complete JOIN statements with foreign keys"
        checked={settings.joinCompletion}
        onChange={(checked) => settings.setSetting("joinCompletion", checked)}
      />

      {/* Suggest Aliases */}
      <ToggleOption
        label="Suggest alias names"
        description="Create aliases after table names"
        checked={settings.suggestAliases}
        onChange={(checked) => settings.setSetting("suggestAliases", checked)}
      />
    </div>
  );
}

function QueryExecutionSettings() {
  const settings = useSettings();

  return (
    <div className="space-y-5">
      <div>
        <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--neutral-11)] mb-3">Execution Behavior</h4>
        <div className="space-y-4">
          <ToggleOption
            label="Execute on Enter"
            description="Run query when pressing Enter in editor"
            checked={settings.executeOnEnter}
            onChange={(checked) => settings.setSetting("executeOnEnter", checked)}
          />

          <div>
            <label className="block text-xs font-medium mb-1.5">Max rows to display</label>
            <input
              type="number"
              min={1}
              value={settings.maxRowsToDisplay}
              onChange={(e) => settings.setSetting("maxRowsToDisplay", parseInt(e.target.value))}
              className="w-24 px-2 py-1.5 text-sm rounded bg-[var(--surface-base)] border border-[var(--neutral-6)] outline-none focus:border-[var(--accent-8)] text-[var(--neutral-12)]"
            />
            <p className="text-[10px] text-[var(--neutral-11)] mt-1">Limit result set size for performance</p>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1.5">Result set prefetch size</label>
            <input
              type="number"
              value={settings.resultSetPrefetchSize}
              onChange={(e) => settings.setSetting("resultSetPrefetchSize", parseInt(e.target.value))}
              className="w-24 px-2 py-1.5 text-sm rounded bg-[var(--surface-base)] border border-[var(--neutral-6)] outline-none focus:border-[var(--accent-8)] text-[var(--neutral-12)]"
            />
          </div>
        </div>
      </div>

      <div className="border-t border-[var(--neutral-6)] pt-4">
        <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--neutral-11)] mb-3">Variable Substitution</h4>
        <ToggleOption
          label="Variable substitution (:var)"
          description='Replace :varname patterns with values before execution. Use :name, :name:default, or :name? for optional.'
          checked={settings.enableQueryVariables ?? true}
          onChange={(checked) => settings.setSetting("enableQueryVariables", checked)}
        />
      </div>
    </div>
  );
}

function ExplorerSettings() {
  const settings = useSettings();

  return (
    <div className="space-y-4">
      <div>
        <label className="block text-xs font-semibold mb-3 text-[var(--neutral-11)] uppercase tracking-wider">Startup</label>
        <div className="space-y-4">
          <ToggleOption
            label="Reconnect previous connection on startup"
            description="Automatically reconnect the connection that was active when the app closed (best effort, never prompts)"
            checked={settings.autoReconnect}
            onChange={(checked) => settings.setSetting("autoReconnect", checked)}
          />
        </div>
      </div>

      <div>
        <label className="block text-xs font-semibold mb-3 text-[var(--neutral-11)] uppercase tracking-wider">Object Visibility</label>
        <div className="grid grid-cols-2 gap-x-8 gap-y-1 bg-[var(--surface-base)]/30 border border-[var(--neutral-6)] rounded-lg p-3">
          <ToggleOption
            label="Tables"
            checked={settings.showTables}
            onChange={(checked) => settings.setSetting("showTables", checked)}
          />
          <ToggleOption
            label="Views"
            checked={settings.showViews}
            onChange={(checked) => settings.setSetting("showViews", checked)}
          />
          <ToggleOption
            label="Functions"
            checked={settings.showFunctions}
            onChange={(checked) => settings.setSetting("showFunctions", checked)}
          />
          <ToggleOption
            label="Triggers"
            checked={settings.showTriggers}
            onChange={(checked) => settings.setSetting("showTriggers", checked)}
          />
          <ToggleOption
            label="Indexes"
            checked={settings.showIndexes}
            onChange={(checked) => settings.setSetting("showIndexes", checked)}
          />
          <ToggleOption
            label="Constraints"
            checked={settings.showConstraints}
            onChange={(checked) => settings.setSetting("showConstraints", checked)}
          />
          <ToggleOption
            label="Sequences"
            checked={settings.showSequences}
            onChange={(checked) => settings.setSetting("showSequences", checked)}
          />
          <ToggleOption
            label="Types"
            checked={settings.showTypes}
            onChange={(checked) => settings.setSetting("showTypes", checked)}
          />
          <ToggleOption
            label="Procedures"
            checked={settings.showProcedures}
            onChange={(checked) => settings.setSetting("showProcedures", checked)}
          />
          <ToggleOption
            label="Operators"
            checked={settings.showOperators}
            onChange={(checked) => settings.setSetting("showOperators", checked)}
          />
        </div>
      </div>

      <div className="space-y-1">
        <label className="block text-xs font-semibold mb-2 text-[var(--neutral-11)] uppercase tracking-wider">Advanced</label>
        <ToggleOption
          label="Show Foreign Tables"
          description="Show foreign tables from fdw, plus each database's foreign-data wrappers, foreign servers and user mappings"
          checked={settings.showForeignTables}
          onChange={(checked) => settings.setSetting("showForeignTables", checked)}
        />

        <ToggleOption
          label="All Namespaces"
          description="Show all schemas without full introspection"
          checked={settings.showAllNamespaces}
          onChange={(checked) => settings.setSetting("showAllNamespaces", checked)}
        />

        <ToggleOption
          label="Show Empty Groups"
          description="Show empty folder groups"
          checked={settings.showEmptyGroups}
          onChange={(checked) => settings.setSetting("showEmptyGroups", checked)}
        />
      </div>
    </div>
  );
}

function LiveTemplatesSettings() {
  const templates = useLiveTemplates();
  const [editingTemplate, setEditingTemplate] = useState<{
    id?: string;
    name: string;
    abbreviation: string;
    template: string;
    description?: string;
  } | null>(null);

  const handleSave = () => {
    if (!editingTemplate || !editingTemplate.abbreviation || !editingTemplate.template) return;
    
    if (editingTemplate.id) {
      templates.updateTemplate(editingTemplate.id, {
        id: editingTemplate.id,
        name: editingTemplate.name || editingTemplate.abbreviation,
        abbreviation: editingTemplate.abbreviation,
        template: editingTemplate.template,
        description: editingTemplate.description
      });
    } else {
      templates.addTemplate({
        id: crypto.randomUUID(),
        name: editingTemplate.name || editingTemplate.abbreviation,
        abbreviation: editingTemplate.abbreviation,
        template: editingTemplate.template,
        description: editingTemplate.description
      });
    }
    setEditingTemplate(null);
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-[var(--neutral-11)] flex-1">
          Use live templates to quickly insert common SQL patterns. Type abbreviation and press Tab.
        </p>
        <Button variant="primary" size="xs" onClick={() => setEditingTemplate({ name: "", abbreviation: "", template: "", description: "" })}>
          + Add
        </Button>
      </div>

      {editingTemplate && (
        <div className="p-2 bg-[var(--surface-panel)] border border-[var(--accent-8)]/50 rounded-lg space-y-2 animate-in fade-in slide-in-from-top-2 duration-200">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[9px] uppercase font-bold text-[var(--neutral-11)] mb-1">Abbreviation</label>
              <input 
                type="text" 
                value={editingTemplate.abbreviation}
                onChange={e => setEditingTemplate({...editingTemplate, abbreviation: e.target.value})}
                placeholder="e.g. ss"
                className="w-full px-2 py-1 text-xs rounded bg-[var(--surface-base)] border border-[var(--neutral-6)] outline-none focus:border-[var(--accent-8)] font-mono"
              />
            </div>
            <div>
              <label className="block text-[9px] uppercase font-bold text-[var(--neutral-11)] mb-1">Name</label>
              <input 
                type="text" 
                value={editingTemplate.name}
                onChange={e => setEditingTemplate({...editingTemplate, name: e.target.value})}
                placeholder="Select Star"
                className="w-full px-2 py-1 text-xs rounded bg-[var(--surface-base)] border border-[var(--neutral-6)] outline-none focus:border-[var(--accent-8)]"
              />
            </div>
          </div>
          <div>
            <label className="block text-[9px] uppercase font-bold text-[var(--neutral-11)] mb-1">Template Content</label>
            <textarea 
              value={editingTemplate.template}
              onChange={e => setEditingTemplate({...editingTemplate, template: e.target.value})}
              placeholder="SELECT * FROM ${1:table};"
              rows={2}
              className="w-full px-2 py-1 text-xs rounded bg-[var(--surface-base)] border border-[var(--neutral-6)] outline-none focus:border-[var(--accent-8)] font-mono resize-none"
            />
            <p className="text-[8px] text-[var(--neutral-11)] mt-0.5">Use $1, $2, etc. for cursor stops.</p>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="xs" onClick={() => setEditingTemplate(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="xs"
              onClick={handleSave}
              disabled={!editingTemplate.abbreviation || !editingTemplate.template}
            >
              Save
            </Button>
          </div>
        </div>
      )}

      <div className="space-y-1.5 max-h-[250px] overflow-y-auto pr-1 custom-scrollbar">
        {templates.templates.map((template) => (
          <div 
            key={template.id} 
            className="flex items-center justify-between p-1.5 bg-[var(--surface-base)] rounded border border-[var(--neutral-6)] shadow-sm hover:border-[var(--neutral-11)] transition-colors group"
          >
            <div className="flex-1 min-w-0 pr-2">
              <div className="flex items-center gap-1.5">
                <kbd className="px-1 py-0.5 bg-[var(--surface-panel)] border border-[var(--neutral-6)] rounded text-[9px] font-bold font-mono text-[var(--accent-11)]">
                  {template.abbreviation}
                </kbd>
                <span className="text-xs font-medium">{template.name}</span>
              </div>
              <pre className="text-[9px] text-[var(--neutral-11)] mt-0.5 font-mono truncate">
                {template.template}
              </pre>
            </div>
            <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
              <IconButton size="xs" onClick={() => setEditingTemplate(template)} label="Edit template" icon={<Edit2 />} />
              <IconButton size="xs" onClick={() => templates.removeTemplate(template.id)} label="Delete template" icon={<Trash2 />} className="text-[var(--danger-11)] hover:bg-[var(--danger-3)]" />
            </div>
          </div>
        ))}
        {templates.templates.length === 0 && (
          <div className="text-center py-4 text-xs text-[var(--neutral-11)] italic border border-dashed border-[var(--neutral-6)] rounded">
            No live templates. Add one above.
          </div>
        )}
      </div>
    </div>
  );
}

function ImportExportSettings() {
  const settings = useSettings();
  
  const toggleFormat = (id: string) => {
    const current = settings.enabledExportFormats;
    if (current.includes(id)) {
      settings.setSetting("enabledExportFormats", current.filter(f => f !== id));
    } else {
      settings.setSetting("enabledExportFormats", [...current, id]);
    }
  };

  return (
    <div className="space-y-5">
      {/* Export Formats */}
      <div>
        <label className="block text-xs font-semibold mb-3 text-[var(--neutral-11)] uppercase tracking-wider">Toolbar Export Formats</label>
        <div className="grid grid-cols-2 gap-x-8 gap-y-2 bg-[var(--surface-base)]/30 border border-[var(--neutral-6)] rounded-lg p-3">
          {[
            { id: "csv", label: "CSV (Comma-Separated Values)", ext: ".csv" },
            { id: "excel", label: "Excel Workbook", ext: ".xlsx" },
            { id: "json", label: "JSON", ext: ".json" },
            { id: "xml", label: "XML Document", ext: ".xml" },
            { id: "html", label: "HTML Table", ext: ".html" },
            { id: "sql", label: "SQL INSERT Statement", ext: ".sql" },
          ].map((format) => (
            <label key={format.id} className="flex items-center gap-2 text-[13px] group cursor-pointer py-0.5">
              <input 
                type="checkbox" 
                checked={settings.enabledExportFormats.includes(format.id)} 
                onChange={() => toggleFormat(format.id)}
                className="rounded border-[var(--neutral-6)] text-[var(--accent-11)] focus:ring-0 cursor-pointer" 
              />
              <span className="group-hover:text-[var(--neutral-12)] transition-colors">{format.label}</span>
              <span className="text-[10px] text-[var(--neutral-11)] ml-auto opacity-40">({format.ext})</span>
            </label>
          ))}
        </div>
      </div>

      {/* CSV Delimiter */}
      <div>
        <label className="block text-xs font-medium mb-2">CSV Delimiter</label>
        <Select
          defaultValue=","
          options={[
            { label: "Comma (,)", value: "," },
            { label: "Semicolon (;)", value: ";" },
            { label: "Tab", value: "\\t" },
            { label: "Pipe (|)", value: "|" },
          ]}
        />
      </div>

      {/* Include Headers */}
      <ToggleOption
        label="Include column headers"
        description="First row contains column names"
        checked={true}
        onChange={() => {}}
      />

      {/* Null Value */}
      <div>
        <label className="block text-xs font-medium mb-2">NULL represented as</label>
        <input
          type="text"
          defaultValue="NULL"
          className="w-full px-3 py-2 text-sm rounded bg-[var(--surface-base)] border border-[var(--neutral-6)] outline-none focus:border-[var(--accent-8)] text-[var(--neutral-12)]"
        />
      </div>

      {/* Quote Character */}
      <div>
        <label className="block text-xs font-medium mb-2">Quote character</label>
        <Select
          defaultValue={'"'}
          options={[
            { label: 'Double quotes (")', value: '"' },
            { label: "Single quotes (')", value: "'" },
          ]}
        />
      </div>
    </div>
  );
}

function AutoSaveSettings() {
  const settings = useSettings();
  return (
    <div className="space-y-5">
      <div>
        <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--neutral-11)] mb-3">Auto Save</h4>
        <div className="space-y-4">
          <ToggleOption
            label="Enable auto-save"
            description="Automatically persist query text at a regular interval so work is never lost, even if the app crashes."
            checked={settings.autoSaveEnabled}
            onChange={(checked) => settings.setSetting("autoSaveEnabled", checked)}
          />

          {settings.autoSaveEnabled && (
            <div>
              <label className="block text-xs font-medium mb-1.5">Save interval (seconds)</label>
              <input
                type="number"
                value={settings.autoSaveInterval}
                onChange={(e) => {
                  const raw = parseInt(e.target.value, 10);
                  const clamped = Math.min(300, Math.max(5, Number.isNaN(raw) ? 30 : raw));
                  settings.setSetting("autoSaveInterval", clamped);
                }}
                className="w-24 px-2 py-1.5 text-sm rounded bg-[var(--surface-base)] border border-[var(--neutral-6)] outline-none focus:border-[var(--accent-8)] text-[var(--neutral-12)]"
                min={5}
                max={300}
              />
              <p className="text-[10px] text-[var(--neutral-11)] mt-1 opacity-60">
                Minimum 5 seconds, maximum 300 seconds (5 minutes).
              </p>
            </div>
          )}

          {settings.autoSaveEnabled && (
            <div>
              <label className="block text-xs font-medium mb-1.5">Save directory</label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={settings.autoSavePath}
                  readOnly
                  title={settings.autoSavePath || undefined}
                  placeholder="Default (app data directory)"
                  className="flex-1 px-2 py-1.5 text-sm rounded bg-[var(--surface-base)] border border-[var(--neutral-6)] outline-none focus:border-[var(--accent-8)] text-[var(--neutral-12)] placeholder:text-[var(--neutral-9)]"
                />
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const { open } = await import("@tauri-apps/plugin-dialog");
                      const selected = await open(AUTO_SAVE_DIR_PICKER);
                      if (selected && typeof selected === "string") {
                        settings.setSetting("autoSavePath", selected);
                      }
                    } catch {
                      // Outside Tauri — skip silently
                    }
                  }}
                  className="px-3 py-1.5 text-xs rounded bg-[var(--accent-9)] text-white hover:bg-[var(--accent-10)] transition-colors"
                >
                  Browse
                </button>
                {settings.autoSavePath && (
                  <button
                    type="button"
                    onClick={() => settings.setSetting("autoSavePath", "")}
                    className="px-3 py-1.5 text-xs rounded border border-[var(--neutral-6)] text-[var(--neutral-12)] hover:bg-[var(--neutral-3)] transition-colors"
                  >
                    Reset
                  </button>
                )}
              </div>
              <p className="text-[10px] text-[var(--neutral-11)] mt-1 opacity-60">
                Choose any folder with Browse; QueryDen gets write access to it. Reset to use the default app data directory.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ToggleOption({ label, description, checked, onChange }: { 
  label: string; 
  description?: string; 
  checked: boolean; 
  onChange: (checked: boolean) => void 
}) {
  return (
    <div className={`flex items-center ${label ? 'justify-between py-1' : 'justify-end'}`}>
      {label && (
        <div className="min-w-0 flex-1 mr-3">
          <div className="text-sm">{label}</div>
          {description && (
            <div className="text-xs text-[var(--neutral-11)] mt-0.5">{description}</div>
          )}
        </div>
      )}
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`w-9 h-5 rounded-full transition-colors shrink-0 ${
          checked ? "bg-[var(--accent-9)]" : "bg-[var(--neutral-6)]"
        }`}
      >
        <div
          className={`w-3.5 h-3.5 rounded-full bg-white transition-transform ${
            checked ? "translate-x-[18px]" : "translate-x-[3px]"
          }`}
        />
      </button>
    </div>
  );
}

const AI_PROVIDERS: { id: AIProvider; label: string; icon: string }[] = [
  { id: "openai", label: "OpenAI", icon: "🤖" },
  { id: "google", label: "Google Gemini", icon: "✨" },
  { id: "anthropic", label: "Anthropic", icon: "🏛️" },
  { id: "local", label: "Local (Ollama, LM Studio)", icon: "🏠" },
];

const AI_ENDPOINT_HELP: Record<AIProvider, { placeholder: string; hint: string }> = {
  openai: {
    placeholder: "https://api.openai.com",
    hint: "Leave empty for OpenAI, or point at any OpenAI-compatible API (e.g. https://openrouter.ai/api/v1).",
  },
  anthropic: { placeholder: "https://api.anthropic.com", hint: "Leave empty unless you route requests through a proxy." },
  google: { placeholder: "https://generativelanguage.googleapis.com", hint: "Leave empty unless you route requests through a proxy." },
  local: {
    placeholder: "http://localhost:11434",
    hint: "Leave empty to try Ollama (localhost:11434), then LM Studio (localhost:1234). Any OpenAI-compatible server works, e.g. http://localhost:8000/v1.",
  },
};

const MODEL_LIST_DEBOUNCE_MS = 600;

interface ModelListState {
  status: "idle" | "loading" | "ready" | "error";
  models: AIModel[];
  error: string | null;
}

const EMPTY_MODEL_LIST: ModelListState = { status: "idle", models: [], error: null };

function ModelPicker({ models, value, onChange }: {
  models: AIModel[];
  value: string;
  onChange: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);

  const term = query.trim().toLowerCase();
  const filtered = term
    ? models.filter((m) => m.id.toLowerCase().includes(term) || m.label.toLowerCase().includes(term))
    : models;
  const customId = query.trim();
  const offerCustom = customId !== "" && !models.some((m) => m.id === customId);
  const optionCount = filtered.length + (offerCustom ? 1 : 0);

  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector('[data-highlighted="true"]')?.scrollIntoView({ block: "nearest" });
  }, [open, highlight]);

  const close = () => {
    setOpen(false);
    setQuery("");
  };

  const commit = (id: string) => {
    onChange(id);
    close();
  };

  const openList = () => {
    setOpen(true);
    setHighlight(Math.max(0, models.findIndex((m) => m.id === value)));
  };

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) {
        openList();
        return;
      }
      setHighlight((h) => Math.min(h + 1, optionCount - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((h) => Math.max(h - 1, 0));
    } else if (e.key === "Enter" && open) {
      e.preventDefault();
      if (highlight < filtered.length) commit(filtered[highlight].id);
      else if (offerCustom) commit(customId);
    } else if (e.key === "Escape" && open) {
      // Keep the dialog's window-level Escape handler from closing Settings.
      e.stopPropagation();
      close();
    }
  };

  const optionClass = (active: boolean) =>
    `flex items-center justify-between gap-3 px-2 py-1.5 rounded-sm text-xs cursor-pointer select-none ${
      active ? "bg-[var(--accent-9)] text-white" : "text-[var(--neutral-12)]"
    }`;

  return (
    <div>
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--neutral-11)] opacity-50" />
        <input
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-autocomplete="list"
          spellCheck={false}
          value={open ? query : value}
          placeholder={open ? `Search ${models.length} models or type an id…` : "Select a model"}
          onFocus={openList}
          onClick={() => {
            if (!open) openList();
          }}
          onBlur={close}
          onChange={(e) => {
            setQuery(e.target.value);
            setHighlight(0);
            setOpen(true);
          }}
          onKeyDown={handleKeyDown}
          className="w-full pl-8 pr-3 py-2 text-sm rounded bg-[var(--surface-base)] border border-[var(--neutral-6)] outline-none focus:border-[var(--accent-8)] font-mono"
        />
      </div>
      {open && (
        <ul
          ref={listRef}
          role="listbox"
          onMouseDown={(e) => e.preventDefault()}
          className="mt-1 max-h-56 overflow-y-auto rounded-md border border-[var(--neutral-6)] bg-[var(--surface-overlay)] p-1 shadow-xl"
        >
          {filtered.map((m, i) => (
            <li
              key={m.id}
              role="option"
              aria-selected={m.id === value}
              data-highlighted={i === highlight}
              onMouseEnter={() => setHighlight(i)}
              onClick={() => commit(m.id)}
              className={optionClass(i === highlight)}
            >
              <span className="truncate">{m.label}</span>
              <span className="flex items-center gap-1.5 shrink-0">
                {m.label !== m.id && (
                  <span className={`font-mono text-[10px] ${i === highlight ? "text-white/80" : "text-[var(--neutral-11)]"}`}>
                    {m.id}
                  </span>
                )}
                {m.id === value && <Check className="w-3.5 h-3.5" />}
              </span>
            </li>
          ))}
          {offerCustom && (
            <li
              role="option"
              aria-selected={false}
              data-highlighted={highlight === filtered.length}
              onMouseEnter={() => setHighlight(filtered.length)}
              onClick={() => commit(customId)}
              className={optionClass(highlight === filtered.length)}
            >
              <span className="truncate">
                Use custom id <span className="font-mono">{customId}</span>
              </span>
            </li>
          )}
          {optionCount === 0 && (
            <li className="px-2 py-1.5 text-xs text-[var(--neutral-11)]">No models match.</li>
          )}
        </ul>
      )}
    </div>
  );
}

function AISettings() {
  const ai = useAI();
  const settings = useSettings();
  const [modelList, setModelList] = useState<ModelListState>(EMPTY_MODEL_LIST);
  const loadSeq = useRef(0);

  const persistAI = (patch: Partial<typeof ai>) => {
    for (const [key, value] of Object.entries(patch)) {
      const settingsKey = `ai${key.charAt(0).toUpperCase()}${key.slice(1)}` as keyof typeof settings;
      if (settingsKey in settings) {
        settings.setSetting(settingsKey, value as any);
      }
    }
  };

  const selectModel = (id: string) => {
    ai.setModel(id);
    persistAI({ model: id });
  };

  const needsKey = providerNeedsApiKey(ai.provider);
  const canList = ai.enabled && (!needsKey || ai.apiKey.trim() !== "");

  const loadModels = useCallback(async () => {
    const seq = ++loadSeq.current;
    const { provider, endpoint, apiKey } = useAI.getState();
    setModelList((prev) => ({ ...prev, status: "loading", error: null }));
    try {
      const models = await listModels(provider, endpoint, apiKey);
      if (seq !== loadSeq.current) return;
      setModelList({ status: "ready", models, error: null });
      const current = useAI.getState().model;
      if (models.length > 0 && !models.some((m) => m.id === current)) {
        useAI.getState().setModel(models[0].id);
        useSettings.getState().setSetting("aiModel", models[0].id);
      }
    } catch (e) {
      if (seq !== loadSeq.current) return;
      setModelList({ status: "error", models: [], error: e instanceof Error ? e.message : String(e) });
    }
  }, []);

  // Another provider's ids are never valid here; drop them immediately.
  useEffect(() => {
    setModelList(EMPTY_MODEL_LIST);
  }, [ai.provider]);

  useEffect(() => {
    loadSeq.current += 1; // discard any response for the previous inputs
    if (!canList) {
      setModelList(EMPTY_MODEL_LIST);
      return;
    }
    setModelList((prev) => ({ ...prev, status: "loading", error: null }));
    const timer = window.setTimeout(() => void loadModels(), MODEL_LIST_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [ai.provider, ai.endpoint, ai.apiKey, canList, loadModels]);

  const endpointHelp = AI_ENDPOINT_HELP[ai.provider];
  const providerLabel = AI_PROVIDERS.find((p) => p.id === ai.provider)?.label ?? ai.provider;

  return (
    <div className="space-y-6">
      <div className="bg-[var(--accent-3)] border border-[var(--accent-6)] rounded-lg p-3 flex gap-3">
        <Sparkles className="w-5 h-5 text-[var(--accent-11)] shrink-0 mt-0.5" />
        <div className="text-xs">
          <p className="font-bold text-[var(--accent-11)] mb-1">Empower your workflow with AI</p>
          <p className="text-[var(--neutral-11)]">Connect your own API provider to generate complex SQL, explain query plans, and fix errors directly in the editor.</p>
        </div>
      </div>

      <ToggleOption
        label="Enable AI Assistant"
        description="Enable AI-powered features in the SQL editor"
        checked={ai.enabled}
        onChange={(checked) => {
          ai.setEnabled(checked);
          persistAI({ enabled: checked });
        }}
      />

      <div className={`space-y-5 transition-all duration-300 ${!ai.enabled ? "opacity-30 pointer-events-none grayscale" : ""}`}>
        <div>
          <label className="block text-xs font-medium mb-2">AI Provider</label>
          <div className="grid grid-cols-2 gap-2">
            {AI_PROVIDERS.map((p) => (
              <button
                key={p.id}
                onClick={() => {
                  ai.setProvider(p.id);
                  persistAI({ provider: p.id });
                }}
                className={`flex items-center gap-2 p-2 rounded border text-xs transition-all ${
                  ai.provider === p.id
                    ? "bg-[var(--accent-3)] border-[var(--accent-8)] text-[var(--accent-11)] font-bold shadow-sm"
                    : "bg-[var(--surface-base)] border-[var(--neutral-6)] hover:border-[var(--neutral-11)]"
                }`}
              >
                <span>{p.icon}</span>
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium mb-2">
            API Key{!needsKey && <span className="font-normal text-[var(--neutral-11)]"> (optional)</span>}
          </label>
          <div className="relative">
            <Bot className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--neutral-11)] opacity-50" />
            <input
              type="password"
              placeholder={needsKey ? `Enter your ${providerLabel} API key...` : "Only if your local server requires one"}
              value={ai.apiKey}
              onChange={(e) => {
                ai.setApiKey(e.target.value);
                persistAI({ apiKey: e.target.value });
              }}
              className="w-full pl-9 pr-3 py-2 text-sm rounded bg-[var(--surface-base)] border border-[var(--neutral-6)] outline-none focus:border-[var(--accent-8)] font-mono"
            />
          </div>
          <p className="text-[10px] text-[var(--neutral-11)] mt-1.5 opacity-60">Keys are stored locally in your filesystem and never sent to our servers.</p>
        </div>

        <div>
          <label className="block text-xs font-medium mb-2">
            Endpoint <span className="font-normal text-[var(--neutral-11)]">(optional)</span>
          </label>
          <div className="relative">
            <Globe className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--neutral-11)] opacity-50" />
            <input
              type="text"
              spellCheck={false}
              placeholder={endpointHelp.placeholder}
              value={ai.endpoint}
              onChange={(e) => {
                ai.setEndpoint(e.target.value);
                persistAI({ endpoint: e.target.value });
              }}
              className="w-full pl-9 pr-3 py-2 text-sm rounded bg-[var(--surface-base)] border border-[var(--neutral-6)] outline-none focus:border-[var(--accent-8)] font-mono"
            />
          </div>
          <p className="text-[10px] text-[var(--neutral-11)] mt-1.5 opacity-60">{endpointHelp.hint}</p>
        </div>

        <div>
          <div className="flex items-center justify-between mb-2">
            <label className="block text-xs font-medium">Model</label>
            <Button
              variant="ghost"
              size="xs"
              onClick={() => void loadModels()}
              disabled={!canList || modelList.status === "loading"}
              leftIcon={<RefreshCw className={`w-3 h-3 ${modelList.status === "loading" ? "animate-spin" : ""}`} />}
            >
              Refresh
            </Button>
          </div>

          {modelList.models.length > 0 ? (
            <ModelPicker models={modelList.models} value={ai.model} onChange={selectModel} />
          ) : (
            <input
              type="text"
              spellCheck={false}
              placeholder="Type a model id"
              value={ai.model}
              onChange={(e) => selectModel(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded bg-[var(--surface-base)] border border-[var(--neutral-6)] outline-none focus:border-[var(--accent-8)] font-mono"
            />
          )}

          {modelList.status === "error" && modelList.error ? (
            <div className="mt-2 rounded border border-[var(--danger-9)]/30 bg-[var(--danger-9)]/10 px-3 py-2 text-xs flex items-start gap-1.5 text-[var(--danger-9)]">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span className="whitespace-pre-wrap break-words min-w-0">
                Couldn't load models: {modelList.error}
                {"\n"}You can still type a model id above.
              </span>
            </div>
          ) : (
            <p className="text-[10px] text-[var(--neutral-11)] mt-1.5 opacity-60 flex items-center gap-1">
              {modelList.status === "loading" ? (
                <>
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Loading models from {providerLabel}…
                </>
              ) : modelList.status === "ready" ? (
                modelList.models.length > 0
                  ? `${modelList.models.length} models available from ${providerLabel}.`
                  : `${providerLabel} returned no chat models. Type a model id above.`
              ) : needsKey ? (
                "Enter an API key to load the models it can use."
              ) : (
                "Models load from your local server automatically."
              )}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

function CopyTransferSettings() {
  const settings = useSettings();
  
  const setSetting = settings.setSetting as any;

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-sm font-semibold mb-3 flex items-center gap-2">
          <Copy className="w-4 h-4" />
          Copy/Transfer Settings
        </h3>
        <p className="text-xs text-[var(--neutral-11)] mb-4">
          Configure how data is copied between databases during merge/transfer operations.
        </p>
      </div>

      <div className="space-y-4">
        <div>
          <label className="text-xs font-medium block mb-1">Copy Method</label>
          <Select
            value={settings.copyMethod}
            onValueChange={(v) => setSetting("copyMethod", v)}
            options={[
              { label: "INSERT...SELECT (Same server)", value: "insert" },
              { label: "COPY TO/FROM (Fastest - Same server)", value: "copy" },
              { label: "pg_dump/pg_restore (Cross-server)", value: "pgdump" },
            ]}
          />
          <p className="text-[10px] text-[var(--neutral-11)] mt-1">
            {settings.copyMethod === "insert" && "Uses INSERT INTO...SELECT - works across databases on same server"}
            {settings.copyMethod === "copy" && "Native PostgreSQL COPY - fastest for bulk data, requires same server"}
            {settings.copyMethod === "pgdump" && "Uses pg_dump pipeline - best for cross-server migrations"}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="text-xs font-medium block mb-1">Batch Size</label>
            <input
              type="number"
              value={settings.copyBatchSize}
              onChange={(e) => setSetting("copyBatchSize", parseInt(e.target.value) || 1000)}
              className="w-full bg-[var(--surface-base)] border border-[var(--neutral-6)] rounded px-3 py-2 text-xs outline-none"
              min={100}
              max={100000}
            />
            <p className="text-[10px] text-[var(--neutral-11)] mt-1">
              Rows per batch (INSERT method)
            </p>
          </div>
          
          <div>
            <label className="text-xs font-medium block mb-1">Parallel Threads</label>
            <input
              type="number"
              value={settings.copyParallel}
              onChange={(e) => setSetting("copyParallel", parseInt(e.target.value) || 4)}
              className="w-full bg-[var(--surface-base)] border border-[var(--neutral-6)] rounded px-3 py-2 text-xs outline-none"
              min={1}
              max={16}
            />
            <p className="text-[10px] text-[var(--neutral-11)] mt-1">
              Parallel workers (pg_restore)
            </p>
          </div>
        </div>

        <div className="space-y-3 pt-2">
          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={settings.copyCompression}
              onChange={(e) => setSetting("copyCompression", e.target.checked)}
              className="rounded"
            />
            Enable compression (pg_restore)
          </label>
          
          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={settings.copyVerifyAfter}
              onChange={(e) => setSetting("copyVerifyAfter", e.target.checked)}
              className="rounded"
            />
            Verify row counts after transfer
          </label>
        </div>

        <div>
          <label className="text-xs font-medium block mb-1">Logging Level</label>
          <Select
            value={settings.copyLoggingLevel}
            onValueChange={(v) => setSetting("copyLoggingLevel", v)}
            options={[
              { label: "Minimal", value: "minimal" },
              { label: "Normal", value: "normal" },
              { label: "Verbose", value: "verbose" },
            ]}
          />
        </div>
      </div>

      <div className="pt-4 border-t border-[var(--neutral-6)]">
        <h4 className="text-xs font-semibold mb-2 flex items-center gap-2">
          <HardDrive className="w-3 h-3" />
          Hardware Utilization
        </h4>
        <div className="bg-[var(--surface-panel)] rounded p-3">
          <div className="flex items-center justify-between text-xs mb-2">
            <span>Memory buffer</span>
            <span className="text-[var(--neutral-11)]">256 MB</span>
          </div>
          <div className="flex items-center justify-between text-xs mb-2">
            <span>Work mem</span>
            <span className="text-[var(--neutral-11)]">128 MB per connection</span>
          </div>
          <div className="flex items-center justify-between text-xs">
            <span>Max worker processes</span>
            <span className="text-[var(--neutral-11)]">{settings.copyParallel} (parallel)</span>
          </div>
        </div>
      </div>

      <div className="pt-4 border-t border-[var(--neutral-6)]">
        <h4 className="text-xs font-semibold mb-2">Transfer Presets</h4>
        <div className="grid grid-cols-3 gap-2">
          <button
            onClick={() => { 
              setSetting("copyMethod", "insert");
              setSetting("copyBatchSize", 500);
              setSetting("copyParallel", 2);
            }}
            className="p-2 bg-[var(--surface-panel)] rounded text-xs hover:bg-[var(--surface-hover)] text-center"
          >
            <div className="font-medium">Small Table</div>
            <div className="text-[10px] text-[var(--neutral-11)]">&lt;10K rows</div>
          </button>
          <button
            onClick={() => { 
              setSetting("copyMethod", "insert");
              setSetting("copyBatchSize", 2000);
              setSetting("copyParallel", 4);
            }}
            className="p-2 bg-[var(--surface-panel)] rounded text-xs hover:bg-[var(--surface-hover)] text-center"
          >
            <div className="font-medium">Medium</div>
            <div className="text-[10px] text-[var(--neutral-11)]">10K-1M rows</div>
          </button>
          <button
            onClick={() => { 
              setSetting("copyMethod", "pgdump");
              setSetting("copyParallel", 8);
              setSetting("copyCompression", true);
            }}
            className="p-2 bg-[var(--surface-panel)] rounded text-xs hover:bg-[var(--surface-hover)] text-center"
          >
            <div className="font-medium">Large</div>
            <div className="text-[10px] text-[var(--neutral-11)]">&gt;1M rows</div>
          </button>
        </div>
      </div>
    </div>
  );
}

function PermissionsSettings() {
  const settings = useSettings();

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-sm font-semibold mb-3 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-[var(--warning-11)]" />
          Safety Rules
        </h3>
        <p className="text-xs text-[var(--neutral-11)] mb-4">
          Enable warnings for potentially dangerous queries in the SQL editor.
        </p>

        <div className="space-y-4">
          <ToggleOption
            label="Warn on TRUNCATE"
            description="Show confirmation dialog before executing TRUNCATE statements"
            checked={settings.safetyWarnOnTruncate}
            onChange={(checked) => settings.setSetting("safetyWarnOnTruncate", checked)}
          />

          <ToggleOption
            label="Warn on DELETE without WHERE"
            description="Prevent accidental full table deletions"
            checked={settings.safetyWarnOnDeleteNoWhere}
            onChange={(checked) => settings.setSetting("safetyWarnOnDeleteNoWhere", checked)}
          />

          <div className="mt-4 p-3 bg-[var(--danger-3)] border border-[var(--danger-6)] rounded-lg">
            <ToggleOption
              label="Allow / Bypass Rules"
              description="Disable all safety warnings and execute immediately"
              checked={settings.bypassSafetyRules}
              onChange={(checked) => settings.setSetting("bypassSafetyRules", checked)}
            />
            <p className="text-[10px] text-[var(--danger-11)] mt-2 font-medium">
              WARNING: Bypassing rules allows critical operations to run without any confirmation.
            </p>
          </div>
        </div>
      </div>

      <div className="pt-4 border-t border-[var(--neutral-6)]">
        <h3 className="text-sm font-semibold mb-2">Rule Patterns</h3>
        <div className="bg-[var(--surface-panel)] rounded p-2 overflow-x-auto">
          <table className="w-full text-left text-[10px] text-[var(--neutral-11)]">
            <thead>
              <tr className="border-b border-[var(--neutral-6)]">
                <th className="pb-1 font-bold">Pattern</th>
                <th className="pb-1 font-bold">Rule Action</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="pt-1 font-mono">TRUNCATE TABLE ...</td>
                <td className="pt-1">Show Warning</td>
              </tr>
              <tr>
                <td className="pt-1 font-mono">DELETE FROM ... (No WHERE)</td>
                <td className="pt-1">Show Warning</td>
              </tr>
              <tr>
                <td className="pt-1 font-mono">DROP DATABASE ...</td>
                <td className="pt-1">Force Confirmation</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function VaultCredentialsSettings() {
  const vault = useVault();
  const connections = useConnections();
  const [editingCred, setEditingCred] = useState<VaultCredential | null>(null);
  const [newCredName, setNewCredName] = useState("");
  const [newCredUser, setNewCredUser] = useState("");
  const [newCredPass, setNewCredPass] = useState("");
  const [statusMsg, setStatusMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const showStatus = (type: "success" | "error", text: string) => {
    setStatusMsg({ type, text });
    setTimeout(() => setStatusMsg(null), 3000);
  };

  const handleAddCredential = () => {
    if (!newCredName) return;
    try {
      const newCred: VaultCredential = {
        id: crypto.randomUUID(),
        name: newCredName,
        username: newCredUser,
        password: newCredPass
      };
      connections.addVaultCredential(newCred);
      setNewCredName("");
      setNewCredUser("");
      setNewCredPass("");
      showStatus("success", `Profile "${newCred.name}" added successfully`);
    } catch (e: any) {
      showStatus("error", `Failed to add profile: ${e.message || String(e)}`);
    }
  };

  const handleUpdateCredential = () => {
    if (!editingCred) return;
    try {
      connections.updateVaultCredential(editingCred.id, {
        name: newCredName,
        username: newCredUser,
        password: newCredPass
      });
      setEditingCred(null);
      setNewCredName("");
      setNewCredUser("");
      setNewCredPass("");
      showStatus("success", `Profile "${newCredName}" updated successfully`);
    } catch (e: any) {
      showStatus("error", `Failed to update profile: ${e.message || String(e)}`);
    }
  };

  const handleDeleteCredential = (cred: VaultCredential) => {
    try {
      connections.removeVaultCredential(cred.id);
      showStatus("success", `Profile "${cred.name}" removed`);
    } catch (e: any) {
      showStatus("error", `Failed to remove profile: ${e.message || String(e)}`);
    }
  };

  const startEdit = (cred: VaultCredential) => {
    setEditingCred(cred);
    setNewCredName(cred.name);
    setNewCredUser(cred.username || "");
    setNewCredPass(cred.password || "");
  };

  const cancelEdit = () => {
    setEditingCred(null);
    setNewCredName("");
    setNewCredUser("");
    setNewCredPass("");
  };

return (
    <div className="space-y-3">
      {/* Status Message */}
      {statusMsg && (
        <div className={`p-2 rounded-lg text-xs font-medium flex items-center gap-2 animate-in fade-in slide-in-from-top-1 duration-200 ${
          statusMsg.type === "success" 
            ? "bg-[var(--success-3)] border border-[var(--success-6)] text-[var(--success-11)]" 
            : "bg-[var(--danger-3)] border border-[var(--danger-6)] text-[var(--danger-11)]"
        }`}>
          {statusMsg.type === "success" ? <CheckCircle className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
          {statusMsg.text}
        </div>
      )}

      {/* Vault Status/Enable - Compact Header */}
      <div className="flex items-center justify-between p-2 bg-[var(--surface-panel)] border border-[var(--neutral-6)] rounded">
        <div className="flex items-center gap-2">
          <Shield className="w-4 h-4 text-[var(--accent-11)]" />
          <span className="text-xs font-semibold">Credential Vault</span>
        </div>
        <ToggleOption
          label=""
          checked={vault.hasVaultEnabled}
          onChange={(checked) => vault.setHasVaultEnabled(checked)}
        />
      </div>

      {vault.hasVaultEnabled && (
        <div className="space-y-2 animate-in fade-in duration-300">
          {/* Compact Credential Form */}
          <div className="p-2 bg-[var(--surface-base)] border border-[var(--accent-8)]/30 rounded-lg space-y-2">
             <div className="text-[10px] font-bold text-[var(--accent-11)] uppercase tracking-wide">
                {editingCred ? "Edit Profile" : "Add Secure Profile"}
             </div>
             <div className="grid grid-cols-1 gap-1.5">
                <input
                  type="text"
                  placeholder="Profile Name"
                  value={newCredName}
                  onChange={(e) => setNewCredName(e.target.value)}
                  className="w-full px-2 py-1 text-sm rounded bg-[var(--surface-panel)] border border-[var(--neutral-6)] outline-none focus:border-[var(--accent-8)]"
                />
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    type="text"
                    placeholder="Username"
                    value={newCredUser}
                    onChange={(e) => setNewCredUser(e.target.value)}
                    className="w-full px-2 py-1 text-sm rounded bg-[var(--surface-panel)] border border-[var(--neutral-6)] outline-none focus:border-[var(--accent-8)]"
                  />
                  <PasswordInput
                    placeholder="Password"
                    value={newCredPass}
                    onChange={(e) => setNewCredPass(e.target.value)}
                    className="w-full px-2 py-1 text-sm rounded bg-[var(--surface-panel)] border border-[var(--neutral-6)] outline-none focus:border-[var(--accent-8)]"
                  />
                </div>
             </div>
             <div className="flex justify-end gap-1.5">
                {editingCred && (
                  <Button variant="ghost" size="xs" onClick={cancelEdit}>
                    Cancel
                  </Button>
                )}
                <Button
                  variant="primary"
                  size="xs"
                  onClick={editingCred ? handleUpdateCredential : handleAddCredential}
                  disabled={!newCredName}
                >
                  {editingCred ? "Update" : "Save"}
                </Button>
             </div>
          </div>

          {/* Compact Credential List */}
          <div className="space-y-1 max-h-[200px] overflow-y-auto custom-scrollbar">
            {connections.vaultCredentials.map((cred) => (
              <div 
                key={cred.id}
                className="flex items-center justify-between px-2 py-1.5 bg-[var(--surface-panel)] border border-[var(--neutral-6)] rounded hover:border-[var(--accent-8)] transition-colors group"
              >
                <div className="flex items-center gap-2">
                  <div className="text-xs font-semibold">{cred.name}</div>
                  <div className="text-xs text-[var(--neutral-11)]">({cred.username || "—"})</div>
                </div>
                <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                  <IconButton size="xs" onClick={() => startEdit(cred)} label="Edit credential" icon={<Edit2 />} />
                  <IconButton size="xs" onClick={() => handleDeleteCredential(cred)} label="Delete credential" icon={<Trash2 />} className="text-[var(--danger-11)] hover:bg-[var(--danger-3)]" />
                </div>
              </div>
            ))}
            {connections.vaultCredentials.length === 0 && (
              <div className="text-center py-3 text-xs text-[var(--neutral-11)] italic border border-dashed border-[var(--neutral-6)] rounded">
                No secure profiles stored.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function UpdatesSettings() {
  const settings = useSettings();
  const channel = settings.updateChannel ?? "stable";

  return (
    <div className="space-y-4">
      <div>
        <div className="text-sm font-semibold mb-2">Update channel</div>
        <div className="space-y-2">
          <ChannelOption
            value="stable"
            current={channel}
            label="Stable"
            description="Tagged releases only. The default for everyone."
            onChange={(v) => settings.setSetting("updateChannel", v)}
          />
          <ChannelOption
            value="beta"
            current={channel}
            label="Beta (experimental)"
            description="Signed pre-release builds from main. Faster fixes, more bugs. Some beta builds may never ship to stable."
            onChange={(v) => settings.setSetting("updateChannel", v)}
          />
        </div>
      </div>

      {channel === "beta" && (
        <div className="rounded border border-[var(--warning-9)]/30 bg-[var(--warning-9)]/10 px-3 py-2 text-xs space-y-1">
          <div className="flex items-center gap-1.5 font-semibold text-[var(--warning-9)]">
            <AlertTriangle className="w-3.5 h-3.5" />
            Heads up
          </div>
          <ul className="list-disc list-inside space-y-0.5 text-[var(--neutral-11)]">
            <li>Beta builds can have bugs that never ship to stable.</li>
            <li>Switching back to Stable here will stop new betas, but the installed beta version stays put — to revert, uninstall and reinstall the latest stable build from <span className="font-mono">queryden.openidle.com</span>.</li>
            <li>When reporting issues, include the version + channel from the About dialog.</li>
          </ul>
        </div>
      )}

      <div className="text-xs text-[var(--neutral-11)]">
        See the <a href="https://queryden.openidle.com/docs/getting-started/beta-channel" target="_blank" rel="noreferrer" className="text-[var(--accent-11)] hover:underline">beta channel docs</a> for details.
      </div>
    </div>
  );
}

function ChannelOption({ value, current, label, description, onChange }: {
  value: "stable" | "beta";
  current: "stable" | "beta";
  label: string;
  description: string;
  onChange: (v: "stable" | "beta") => void;
}) {
  const selected = current === value;
  return (
    <button
      type="button"
      onClick={() => onChange(value)}
      className={`w-full text-left rounded border px-3 py-2 transition-colors ${
        selected
          ? "border-[var(--accent-8)] bg-[var(--accent-3)]"
          : "border-[var(--neutral-6)] hover:bg-[var(--neutral-6)]/40"
      }`}
    >
      <div className="flex items-center gap-2">
        <span
          className={`w-4 h-4 rounded-full border-2 shrink-0 flex items-center justify-center ${
            selected ? "border-[var(--accent-8)]" : "border-[var(--neutral-11)]"
          }`}
        >
          {/* Flex-centered. The old `m-[3px]` overflowed the inner
              border-box (6px dot + 6px margin > 10px inner space) and
              pushed the dot down-right. */}
          {selected && (
            <span className="block w-1.5 h-1.5 rounded-full bg-[var(--accent-9)]" />
          )}
        </span>
        <span className="text-sm font-medium">{label}</span>
      </div>
      <div className="text-xs text-[var(--neutral-11)] mt-1 ml-5">{description}</div>
    </button>
  );
}

const CLI_TOOL_KINDS: { kind: string; label: string; binary: string; usedFor: string }[] = [
  { kind: "postgresql", label: "PostgreSQL", binary: "psql", usedFor: "psql console connections and \\d meta-commands" },
  { kind: "mysql", label: "MySQL", binary: "mysql", usedFor: "detected only — not used by any feature yet" },
  { kind: "mongodb", label: "MongoDB", binary: "mongosh", usedFor: "detected only — not used by any feature yet" },
];

const CLI_SOURCE_LABEL: Record<string, string> = {
  path: "Found on PATH",
  install_dir: "Found in install folder",
  cached: "Downloaded by QueryDen",
};

function formatBytes(bytes: number): string {
  if (bytes <= 0) return "0 MB";
  const mb = bytes / (1024 * 1024);
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

function CliToolsSettings() {
  const cli = useCliStore();
  const confirmDialog = useConfirmDialog();
  const [refreshing, setRefreshing] = useState(false);
  const [downloadingKind, setDownloadingKind] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [removingKey, setRemovingKey] = useState<string | null>(null);

  const refresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([cli.fetchTools(), cli.listCached()]);
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleDownload = async (kind: string) => {
    setActionError(null);
    setDownloadingKind(kind);
    try {
      await cli.ensureTool(kind);
      await cli.listCached();
    } catch (e) {
      setActionError(String(e));
    } finally {
      setDownloadingKind(null);
    }
  };

  const handleRemove = async (kind: string, majorVersion: number) => {
    const key = `${kind}-${majorVersion}`;
    const confirmed = await confirmDialog.confirm({
      title: "Remove cached CLI tool",
      message: `Remove the cached ${kind} ${majorVersion} binaries from disk? You can re-download it later if needed.`,
      confirmLabel: "Remove",
      type: "danger",
    });
    if (!confirmed) return;
    setRemovingKey(key);
    try {
      await cli.removeCached(kind, majorVersion);
    } catch (e) {
      const errMsg = e instanceof Error ? e.message : String(e);
      setActionError(`Failed to remove ${kind} v${majorVersion}: ${errMsg}`);
    } finally {
      setRemovingKey(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--neutral-11)]">CLI Tools</h4>
        <Button
          variant="ghost"
          size="xs"
          leftIcon={<RefreshCw className={`w-3 h-3 ${refreshing ? "animate-spin" : ""}`} />}
          onClick={refresh}
          disabled={refreshing}
        >
          Refresh
        </Button>
      </div>
      <p className="text-xs text-[var(--neutral-11)] -mt-3">
        QueryDen looks for each tool on your PATH, then in the standard install folders
        (Program Files, /Library/PostgreSQL, Postgres.app, Homebrew, /usr/lib/postgresql), so a
        tool installed outside PATH is still found. Install a missing tool, then press Refresh.
      </p>

      {actionError && (
        <div className="rounded border border-[var(--danger-9)]/30 bg-[var(--danger-9)]/10 px-3 py-2 text-xs flex items-start gap-1.5 text-[var(--danger-9)] whitespace-pre-wrap">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          {actionError}
        </div>
      )}

      <div className="space-y-3">
        {CLI_TOOL_KINDS.map(({ kind, label, binary, usedFor }) => {
          const info = cli.tools.find((t) => t.kind === kind);
          const cachedVersions = cli.cachedTools.filter((t) => t.kind === kind);
          const isDownloading = downloadingKind === kind;

          return (
            <div key={kind} className="rounded border border-[var(--neutral-6)] bg-[var(--surface-panel)] p-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-medium">
                    {label} <span className="text-[11px] text-[var(--neutral-11)] font-mono">{binary}</span>
                  </div>
                  <div className="text-[11px] text-[var(--neutral-11)]">{usedFor}</div>
                </div>
                {info?.available ? (
                  <div className="flex items-center gap-1.5 text-xs text-[var(--success-9)] shrink-0">
                    <CheckCircle className="w-3.5 h-3.5" />
                    {CLI_SOURCE_LABEL[info.source ?? "path"]}
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 text-xs text-[var(--neutral-11)] shrink-0">
                    <AlertCircle className="w-3.5 h-3.5" />
                    {info ? "Not installed" : "Checking…"}
                  </div>
                )}
              </div>

              {info?.available && (
                <div className="mt-1.5 space-y-0.5 text-[11px] text-[var(--neutral-11)]">
                  {info.version && <div className="text-[var(--neutral-12)]">{info.version}</div>}
                  {info.path && (
                    <div className="font-mono truncate" title={info.path}>
                      {info.path}
                    </div>
                  )}
                </div>
              )}

              {cachedVersions.length > 0 && (
                <div className="mt-2 space-y-1.5">
                  {cachedVersions.map((cached) => {
                    const key = `${cached.kind}-${cached.majorVersion}`;
                    return (
                      <div
                        key={key}
                        className="flex items-center justify-between rounded bg-[var(--surface-base)] border border-[var(--neutral-6)] px-2 py-1.5"
                      >
                        <div className="text-xs">
                          <span className="font-medium">Downloaded v{cached.majorVersion}</span>
                          <span className="text-[var(--neutral-11)] ml-2">{formatBytes(cached.sizeBytes)}</span>
                        </div>
                        <IconButton
                          icon={<Trash2 />}
                          label="Remove cached version"
                          size="sm"
                          variant="ghost"
                          disabled={removingKey === key}
                          onClick={() => handleRemove(cached.kind, cached.majorVersion)}
                        />
                      </div>
                    );
                  })}
                </div>
              )}

              {info && !info.available && (
                <div className="mt-2 space-y-2">
                  {info.downloadable && (
                    <Button
                      variant="secondary"
                      size="xs"
                      leftIcon={<Download className="w-3 h-3" />}
                      loading={isDownloading}
                      onClick={() => handleDownload(kind)}
                    >
                      Download {binary}
                    </Button>
                  )}
                  <pre className="text-[11px] text-[var(--neutral-11)] leading-relaxed whitespace-pre-wrap font-sans">
                    {info.systemInstallHint}
                  </pre>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
