import { useState } from "react";
import { Ban } from "lucide-react";
import { Dialog } from "../ui/Dialog";
import { Button } from "../ui/Button";
import { CONNECTION_COLOR_PRESETS } from "../../config/connectionColors";

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

interface FolderColorDialogProps {
  folderName: string;
  initialColor: string | undefined;
  /** Connections in the folder and its subfolders that have their own colour. */
  ownColorConnectionCount: number;
  onCancel: () => void;
  onSave: (color: string | undefined, applyToConnections: boolean) => void;
}

export function FolderColorDialog({ folderName, initialColor, ownColorConnectionCount, onCancel, onSave }: FolderColorDialogProps) {
  const [color, setColor] = useState<string | undefined>(initialColor);
  const [custom, setCustom] = useState(initialColor ?? "");
  const [applyToConnections, setApplyToConnections] = useState(true);
  const customValid = custom === "" || HEX_COLOR.test(custom);

  const pick = (next: string | undefined) => {
    setColor(next);
    setCustom(next ?? "");
  };

  return (
    <Dialog open onClose={onCancel} className="max-w-[380px]">
      <Dialog.Title onClose={onCancel}>Folder colour: {folderName}</Dialog.Title>
      <Dialog.Body className="space-y-4">
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => pick(undefined)}
            aria-pressed={color === undefined}
            aria-label="No colour"
            title="No colour"
            className={`w-6 h-6 rounded-full border flex items-center justify-center transition-all ${
              color === undefined ? "border-[var(--neutral-12)] scale-110" : "border-[var(--neutral-7)] hover:scale-105"
            }`}
          >
            <Ban className="w-3.5 h-3.5 text-[var(--neutral-11)]" />
          </button>
          {CONNECTION_COLOR_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => pick(preset)}
              aria-pressed={color === preset}
              aria-label={`Set folder colour ${preset}`}
              title={preset}
              className={`w-6 h-6 rounded-full border transition-all ${
                color === preset ? "border-[var(--neutral-12)] scale-110" : "border-transparent hover:scale-105"
              }`}
              style={{ backgroundColor: preset }}
            />
          ))}
        </div>

        <label className="flex items-center gap-2 text-xs">
          <span className="text-[var(--neutral-11)] w-16 shrink-0">Custom</span>
          <input
            type="color"
            value={color && HEX_COLOR.test(color) ? color : "#06b6d4"}
            onChange={(e) => pick(e.target.value)}
            className="w-7 h-7 rounded cursor-pointer bg-transparent border border-[var(--neutral-7)]"
            aria-label="Pick a custom colour"
          />
          <input
            type="text"
            value={custom}
            placeholder="#rrggbb"
            onChange={(e) => {
              setCustom(e.target.value);
              if (HEX_COLOR.test(e.target.value)) setColor(e.target.value.toLowerCase());
            }}
            className={`flex-1 px-2 py-1 rounded bg-[var(--surface-base)] border font-mono outline-none ${
              customValid ? "border-[var(--neutral-7)] focus:border-[var(--accent-8)]" : "border-[var(--danger-9)]"
            }`}
          />
        </label>

        <label className="flex items-start gap-2 text-xs cursor-pointer">
          <input
            type="checkbox"
            checked={applyToConnections}
            onChange={(e) => setApplyToConnections(e.target.checked)}
            className="mt-0.5"
          />
          <span>
            Use this colour for the connections in this folder
            <span className="block text-[var(--neutral-11)] mt-0.5">
              {ownColorConnectionCount > 0
                ? `${ownColorConnectionCount} connection${ownColorConnectionCount === 1 ? " has its" : "s have their"} own colour and will switch to the folder's. New connections in the folder use it automatically.`
                : "Connections without their own colour, and new connections in the folder, use it automatically."}
            </span>
          </span>
        </label>
      </Dialog.Body>
      <Dialog.Footer>
        <Button variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>
        <Button variant="primary" size="sm" disabled={!customValid} onClick={() => onSave(color, applyToConnections)}>Save</Button>
      </Dialog.Footer>
    </Dialog>
  );
}
