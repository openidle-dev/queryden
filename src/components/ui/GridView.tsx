import React, { useMemo, useCallback, useState } from "react";
import DataEditor, { 
  GridCell, 
  GridCellKind, 
  GridColumn, 
  Theme,
  EditableGridCell,
  Item,
  BooleanCell,
  CustomCell,
  CustomRenderer,
  DrawArgs,
  measureTextCached,
  getMiddleCenterBias,
} from "@glideapps/glide-data-grid";
import "@glideapps/glide-data-grid/dist/index.css";
import { useTheme } from "../../contexts/ThemeContext";
import { CANVAS_TOKENS, isDarkTheme, type AppTheme } from "../../config/themes";
import { toNormalizedBytes, detectFileType, detectBinaryColumns, binaryCellLabel, isBinaryValue, FileType } from "../../utils/binaryUtils";
import { isBoolType, isDateTimeType, inferColumnType, getTypeHeaderPrefix } from "../../utils/columnTypes";

import { editedCellValue, isFkCellData, type FkCellData } from "./fkCell";

interface FkEditorProps {
  value: GridCell;
  onChange: (newValue: GridCell) => void;
  onFinishedEditing: (newValue?: GridCell, movement?: readonly [-1 | 0 | 1, -1 | 0 | 1]) => void;
  /** The key that started editing (type-to-edit), which replaces the value. */
  initialValue?: string;
}

/**
 * Plain-text editor for FK cells. Every keystroke is reported to the grid,
 * because the grid commits the last reported value itself when Tab or a
 * click elsewhere ends the edit; an editor that only reported on Enter let
 * Tab commit the FK cell's internal object, saved as "[object Object]".
 * Defined once at module level so the input isn't remounted while typing.
 */
function FkTextEditor({ value, onChange, initialValue }: FkEditorProps) {
  const original = isFkCellData((value as CustomCell).data)
    ? (value as CustomCell<FkCellData>).data.value
    : "displayData" in value ? String(value.displayData ?? "") : "";
  const [text, setText] = useState(initialValue ?? (original === "NULL" ? "" : original));
  const toCell = (t: string): GridCell => ({
    kind: GridCellKind.Text,
    data: t === "" ? (null as unknown as string) : t,
    displayData: t,
    allowOverlay: true,
  });
  // Type-to-edit: the typed key is already a change, even if Tab follows at once.
  React.useEffect(() => {
    if (initialValue !== undefined) onChange(toCell(initialValue));
    // Once, for the key that opened the editor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="w-full h-full bg-[var(--surface-base)] p-1 flex items-center">
      <input
        type="text"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          onChange(toCell(e.target.value));
        }}
        // Enter, Tab and Escape are the grid's: it commits the last reported
        // value (or cancels) and moves the selection like any other cell.
        autoFocus
        // Caret after the text, so typing continues after the key that opened the editor.
        onFocus={(e) => {
          const end = e.currentTarget.value.length;
          e.currentTarget.setSelectionRange(end, end);
        }}
        className="w-full bg-transparent text-[var(--neutral-12)] outline-none border-none text-[13px] font-mono"
      />
    </div>
  );
}

const ICON_W = 12;
const ICON_PAD = 6;

const fkCellRenderer: CustomRenderer<CustomCell<FkCellData>> = {
  kind: GridCellKind.Custom,
  isMatch: (cell): cell is CustomCell<FkCellData> =>
    cell.kind === GridCellKind.Custom &&
    typeof cell.data === "object" &&
    cell.data !== null &&
    "__fk__" in cell.data,
  needsHover: false,
  needsHoverPosition: true,
  draw: (args: DrawArgs<CustomCell<FkCellData>>, cell: CustomCell<FkCellData>) => {
    const { ctx, theme, rect, hoverX, hoverY, overrideCursor } = args;
    const txt = cell.data.value;
    const s = ICON_W;

    ctx.font = theme.baseFontFull;
    const bias = getMiddleCenterBias(ctx, theme);
    const padding = theme.cellHorizontalPadding;

    // Draw FK text in link color
    ctx.fillStyle = theme.linkColor;
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(txt, rect.x + padding, rect.y + rect.height / 2 + bias);

    // Blue external link icon on the right
    const iconX = rect.x + rect.width - s - ICON_PAD;
    const iconY = rect.y + (rect.height - s) / 2;

    const localIconX = rect.width - s - ICON_PAD;
    const localIconY = (rect.height - s) / 2;

    const isHoveringIcon =
      hoverX !== undefined && hoverY !== undefined &&
      hoverX >= localIconX && hoverX <= localIconX + s &&
      hoverY >= localIconY && hoverY <= localIconY + s;

    if (isHoveringIcon && overrideCursor) {
      overrideCursor("pointer");
    }

    const iconColor = isHoveringIcon ? theme.accentColor : theme.linkColor;
    ctx.strokeStyle = iconColor;
    ctx.lineWidth = 1.2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // Draw the box (open at top-right)
    ctx.beginPath();
    ctx.moveTo(iconX + s * 0.6, iconY + s * 0.15);
    ctx.lineTo(iconX + s * 0.15, iconY + s * 0.15);
    ctx.lineTo(iconX + s * 0.15, iconY + s * 0.85);
    ctx.lineTo(iconX + s * 0.85, iconY + s * 0.85);
    ctx.lineTo(iconX + s * 0.85, iconY + s * 0.4);
    ctx.stroke();

    // Draw diagonal arrow pointing up-right
    ctx.beginPath();
    ctx.moveTo(iconX + s * 0.4, iconY + s * 0.6);
    ctx.lineTo(iconX + s * 0.85, iconY + s * 0.15);
    ctx.stroke();

    // Arrow tip
    ctx.beginPath();
    ctx.moveTo(iconX + s * 0.65, iconY + s * 0.15);
    ctx.lineTo(iconX + s * 0.85, iconY + s * 0.15);
    ctx.lineTo(iconX + s * 0.85, iconY + s * 0.35);
    ctx.stroke();
  },
  onClick: (args) => {
    const { bounds, posX, posY, preventDefault } = args;
    // posX/posY are cell-relative (localEventX = ev.clientX - bounds.x);
    // bounds.width/height are the cell dimensions.
    const s = ICON_W;
    const iconX = bounds.width - s - ICON_PAD;
    const iconY = (bounds.height - s) / 2;
    if (posX >= iconX && posX <= iconX + s && posY >= iconY && posY <= iconY + s) {
      args.cell.data.onNavigate();
      preventDefault?.();
    }
    return undefined;
  },
  measure: (ctx, cell, theme) =>
    measureTextCached(cell.data.value, ctx, theme.baseFontFull).width +
    theme.cellHorizontalPadding * 2 + ICON_W + ICON_PAD,
  provideEditor: () => undefined,
};

interface GridViewProps {
  data: any[];
  columns: string[];
  onCellEdited?: (rowIdx: number, col: string, newValue: any) => void;
  onRowClicked?: (rowIdx: number) => void;
  onRowDoubleClicked?: (rowIdx: number) => void;
  onHeaderClicked?: (colIdx: number) => void;
  onCellContextMenu?: (
    rowIdx: number,
    colIdx: number,
    pos: { clientX: number; clientY: number }
  ) => void;
  onBinaryCellClick?: (rowIdx: number, col: string, bytes: Uint8Array, fileType: FileType, base64?: string) => void;
  isProductionMode?: boolean;
  rowMarkers?: "none" | "number" | "checkbox" | "both";
  gridSelection?: any;
  onGridSelectionChange?: (selection: any) => void;
  onColumnResized?: (col: string, newWidth: number) => void;
  onColumnMoved?: (fromIdx: number, toIdx: number) => void;
  columnWidths?: Record<string, number>;
  isReadOnly?: boolean;
  columnTypes?: Record<string, string>;
  /**
   * Full table schema for FK-aware inline editing. When present, FK columns
   * render a searchable dropdown of referenced PK values.
   */
  tableSchema?: {
    columns: { name: string; type: string; nullable: boolean; default: string | null }[];
    foreignKeys: { columns: string[]; refTable: string; refColumns: string[] }[];
    primaryKeys?: string[];
  };
  loadFKOptions?: (fk: { refTable: string; refColumns: string[] }, search: string) => Promise<{ pk: any; label: string }[]>;
  onFkCellClick?: (fk: { refTable: string; refColumns: string[] }, fkValue: any) => void;
}

export interface GridViewRef {
  scrollToColumn: (colIdx: number) => void;
  scrollToRow: (rowIdx: number) => void;
  focus: () => void;
}

// Glide Data Grid renders to a <canvas>, so it can't read CSS `var()`. The
// palette is built from the literal-hex mirrors of the globals.css scale in
// config/themes.ts (CANVAS_TOKENS); keep those in sync with globals.css.
type GridPalette = ReturnType<typeof buildGridPalette>;

const hexToRgba = (hex: string, alpha: number): string => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
};

const buildGridPalette = (theme: AppTheme) => {
  const t = CANVAS_TOKENS[theme];
  const light = !isDarkTheme(theme);
  return {
    cellBg: t.neutral1,
    headerBg: t.neutral2,
    headerHoverBg: t.neutral3,
    headerFocusBg: t.neutral4,
    border: t.neutral6,
    text: t.neutral12,
    textMuted: t.neutral11,
    textFaint: t.neutral9,
    accent: t.accent9,
    accentText: t.accent11,
    accentTint: hexToRgba(t.accent9, light ? 0.12 : 0.2),
    numPos: t.success11,
    numNeg: t.danger11,
    newTint: hexToRgba(t.success9, light ? 0.1 : 0.15),
    modTint: hexToRgba(t.warning9, light ? 0.12 : 0.15),
  };
};

const getTheme = (p: GridPalette): Partial<Theme> => ({
  accentColor: p.accent,
  accentLight: p.accentTint,
  textDark: p.text,
  textMedium: p.textMuted,
  textLight: p.textFaint,
  bgCell: p.cellBg,
  bgHeader: p.headerBg,
  bgHeaderHasFocus: p.headerFocusBg,
  bgHeaderHovered: p.headerHoverBg,
  headerFontStyle: "bold 12px var(--font-sans)",
  baseFontStyle: "13px 'JetBrains Mono', 'Fira Code', monospace",
  textHeader: p.text,
  lineHeight: 1.4,
  fontFamily: "var(--font-sans)",
  // Added for overlay editor consistency
  bgSearchResult: p.accentTint,
  drilldownBorder: p.border,
  editorFontSize: "13px",
  linkColor: p.accentText,
});


const maskValue = (val: string) => {
  if (!val) return val;
  if (val.includes("@")) return "******@***.***";
  if (val.length > 10) return val.substring(0, 3) + "********";
  return "********";
};

const EMPTY_RESULT_SCROLL_STEP_PX = 150;
const MAX_CELL_DISPLAY_CHARS = 1000;

export const GridView = React.forwardRef<GridViewRef, GridViewProps>(({
  data,
  columns,
  onCellEdited,
  onCellContextMenu,
  onBinaryCellClick,
  isProductionMode = false,
  rowMarkers = "both",
  gridSelection,
  onGridSelectionChange,
  onColumnResized,
  onColumnMoved,
  columnWidths,
  onHeaderClicked,
  isReadOnly = false,
  columnTypes,
  tableSchema,
  onFkCellClick
}, ref) => {
  const editorRef = React.useRef<any>(null);
  const [hoveredHeader, setHoveredHeader] = useState<{ colIdx: number; bounds: { x: number; y: number; width: number; height: number } } | null>(null);
  // Glide's onCellContextMenu event carries only canvas-relative coords
  // (localEventX/Y) — no pageX/clientX. Capture the native event's viewport
  // coords on the way down (capture phase, so it runs even if glide stops
  // propagation) and hand those to the consumer for fixed positioning.
  const lastContextMenuPos = React.useRef({ x: 0, y: 0 });

  React.useImperativeHandle(ref, () => ({
    scrollToColumn: (colIdx: number) => {
      editorRef.current?.scrollTo(colIdx, 0, "start", "nearest");
    },
    scrollToRow: (rowIdx: number) => {
      editorRef.current?.scrollTo(0, rowIdx, "nearest", "start");
    },
    focus: () => {
      editorRef.current?.focus();
    }
  }));

  const { theme } = useTheme();
  const palette = useMemo(() => buildGridPalette(theme), [theme]);
  const gridTheme = useMemo(() => getTheme(palette), [palette]);

  const fkCols = useMemo(() => {
    const map = new Map<string, { refTable: string; refColumns: string[] }>();
    if (tableSchema?.foreignKeys) {
      for (const fk of tableSchema.foreignKeys) {
        for (const col of fk.columns) {
          map.set(col, { refTable: fk.refTable, refColumns: fk.refColumns });
        }
      }
    }
    return map;
  }, [tableSchema]);

  const primaryKeyCols = useMemo(() => new Set(tableSchema?.primaryKeys ?? []), [tableSchema]);

  const gridColumns = useMemo<GridColumn[]>(() => 
    columns.map(col => {
      let type = columnTypes?.[col];
      if (!type) {
        type = inferColumnType(data, col);
      }
      
      const isFk = fkCols.has(col);
      const prefix = type ? getTypeHeaderPrefix(type, isFk, primaryKeyCols.has(col)) : "";
      const title = `${prefix}${col}`;
      
      return { 
        title, 
        id: col, 
        width: columnWidths?.[col] || 150, 
        hasMenu: false 
      };
    }), 
  [columns, columnWidths, columnTypes, fkCols, primaryKeyCols, data]);

  // Pre-compute column metadata so getCellContent avoids per-cell string ops
  const sensitiveColumns = useMemo(() => new Set(
    columns.filter(col => {
      const low = col.toLowerCase();
      return low.includes("email") || low.includes("password") || low.includes("token") ||
        low.includes("secret") || low.includes("key") || low.includes("phone") ||
        low.includes("ssn") || low.includes("credit_card") || low.includes("card_number") ||
        low.includes("cvv") || low.includes("address") || low.includes("dob") ||
        low.includes("date_of_birth") || low.includes("social_security");
    })
  ), [columns]);

  // Issue #51: prefer the SQL type from schema introspection (when available);
  // fall back to the legacy name heuristic when no type is known (ad-hoc query
  // results). See `isDateTimeType`.
  const dateColumns = useMemo(() => new Set(
    columns.filter(col => isDateTimeType(columnTypes?.[col], col))
  ), [columns, columnTypes]);

  const binaryColumns = useMemo(() => detectBinaryColumns(data, columns), [data, columns]);

  const getCellContent = useCallback((cell: Item): GridCell => {
    const [colIdx, rowIdx] = cell;
    const col = columns[colIdx];
    const row = data[rowIdx];
    let val = row ? row[col] : undefined;

    const isSensitive = isProductionMode && typeof val === "string" && sensitiveColumns.has(col);

    // A cell is editable when the grid is not read-only.
    // With editOnType=true, clicking a cell and typing opens the overlay immediately.
    const canEdit = !isReadOnly;

    if (isSensitive) {
      val = maskValue(val);
    }

    const isNew = data[rowIdx]?._isNew;
    const isModified = data[rowIdx]?._isModified;

    // Build theme override safely to avoid undefined color errors
    const themeOverride: any = {};
    
    if (isNew) {
      themeOverride.bgCell = palette.newTint;
    } else if (isModified) {
      themeOverride.bgCell = palette.modTint;
    }

    if (val === null || val === undefined) {
      // FK columns: custom cell so provideEditor opens the FK dropdown even for null cells
      const isFkNull = fkCols.has(col) && canEdit;
      if (isFkNull) {
        const fk = fkCols.get(col)!;
        return {
          kind: GridCellKind.Custom,
          data: {
            __fk__: true,
            value: "",
            fkCol: col,
            fk,
            fkValue: null,
            onNavigate: () => { onFkCellClick?.(fk, null); },
          } as FkCellData,
          copyData: "",
          allowOverlay: canEdit,
          readonly: false,
          themeOverride: {
            ...themeOverride,
            textDark: palette.textFaint,
          }
        } as CustomCell<FkCellData>;
      }
      // New rows start life as all-NULL, which would render every cell as
      // plain "NULL" text with no type widget. Infer the widget from the
      // column type instead so booleans get a checkbox and datetimes get the
      // picker. Untouched cells keep their NULL value — only an edit writes.
      if (isNew && canEdit) {
        if (isBoolType(columnTypes?.[col], col)) {
          // Native empty checkbox: renders faint until hover, click toggles
          // null -> true. Untouched cells keep their NULL row value.
          return {
            kind: GridCellKind.Boolean,
            data: null,
            allowOverlay: false,
            readonly: false,
            themeOverride,
          } as BooleanCell;
        }
        if (dateColumns.has(col)) {
          return {
            kind: GridCellKind.Text,
            data: "",
            displayData: "",
            allowOverlay: true,
            readonly: false,
            themeOverride: {
              ...themeOverride,
              textDark: palette.accentText,
              baseFontStyle: "italic 13px 'JetBrains Mono', monospace",
            },
          };
        }
      }
      return {
        kind: GridCellKind.Text,
        data: "",
        displayData: "NULL",
        allowOverlay: canEdit,
        readonly: !canEdit,
        themeOverride: {
          ...themeOverride,
          textDark: palette.textFaint,
        }
      };
    }

    // FK columns: custom cell with icon (DBeaver-style)
    if (fkCols.has(col) && canEdit) {
      const fk = fkCols.get(col)!;
      return {
        kind: GridCellKind.Custom,
          data: {
            __fk__: true,
            value: String(val),
            fkCol: col,
            fk,
            fkValue: val,
            onNavigate: () => { onFkCellClick?.(fk, val); },
          } as FkCellData,
        copyData: String(val),
        allowOverlay: canEdit,
        readonly: false,
        themeOverride: {
          ...themeOverride,
        }
      } as CustomCell<FkCellData>;
    }

    // Common text color for data rows
    themeOverride.textDark = palette.text;

    // A binary value is never a date, whatever its column is called.
    if (dateColumns.has(col) && !isBinaryValue(val)) {
      return {
        kind: GridCellKind.Text,
        data: String(val),
        displayData: String(val),
        allowOverlay: canEdit,
        readonly: !canEdit,
        themeOverride: {
          ...themeOverride,
          textDark: palette.accentText,
          baseFontStyle: "italic 13px 'JetBrains Mono', monospace"
        }
      };
    }

    if (typeof val === "number") {
      return {
        kind: GridCellKind.Number,
        data: val,
        displayData: val.toString(),
        allowOverlay: canEdit,
        readonly: !canEdit,
        themeOverride: {
          ...themeOverride,
          textDark: val > 0 ? palette.numPos : (val < 0 ? palette.numNeg : palette.textMuted)
        }
      };
    }

    // Only real booleans get a checkbox: every engine now delivers boolean
    // columns as JSON true/false. Text that happens to read 't', 'f', 'true'
    // or 'false' (a status code, pg_class.relkind…) stays text.
    if (typeof val === "boolean") {
      return {
        kind: GridCellKind.Boolean,
        data: val,
        allowOverlay: canEdit,
        readonly: !canEdit,
        maxSize: 14,
        themeOverride: themeOverride
      } as BooleanCell;
    }

    // Binary / BLOB / BYTEA — a label from the value's size and first bytes;
    // the full value is only decoded when the cell is opened.
    if (binaryColumns.has(col) || isBinaryValue(val)) {
      const label = binaryCellLabel(val);
      if (label !== null) {
        return {
          kind: GridCellKind.Text,
          data: `__binary__${col}`,
          displayData: label,
          allowOverlay: false,
          readonly: true,
          themeOverride: {
            ...themeOverride,
            textDark: palette.accentText,
          }
        };
      }
    }

    if (typeof val === "object" && val !== null) {
      const str = JSON.stringify(val);
      return {
        kind: GridCellKind.Text,
        data: str,
        displayData: str.length > 50 ? str.substring(0, 50) + "..." : str,
        allowOverlay: canEdit,
        readonly: !canEdit,
        themeOverride
      };
    }

    const text = String(val);
    return {
      kind: GridCellKind.Text,
      data: text,
      // The canvas measures the whole string on every paint; a cell shows a
      // line at most, so a multi-MB text value only draws its start.
      displayData: text.length > MAX_CELL_DISPLAY_CHARS ? `${text.slice(0, MAX_CELL_DISPLAY_CHARS)}\u2026` : text,
      allowOverlay: canEdit,
      readonly: !canEdit,
      themeOverride
    };
  }, [data, columns, isProductionMode, palette, isReadOnly, sensitiveColumns, dateColumns, binaryColumns, fkCols, onFkCellClick]);

  return (
    <div
      className="gridview-scroll w-full h-full relative overflow-hidden bg-[var(--surface-base)]"
      // A zero-row result has no cells for the wheel or arrow keys to move
      // through, so they scroll the column headers sideways instead.
      onWheel={data.length === 0 ? (e) => {
        if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
        const scroller = e.currentTarget.querySelector<HTMLElement>(".dvn-scroller");
        if (scroller) scroller.scrollLeft += e.deltaY;
      } : undefined}
      onKeyDownCapture={data.length === 0 ? (e) => {
        if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
        const scroller = e.currentTarget.querySelector<HTMLElement>(".dvn-scroller");
        if (!scroller) return;
        const target =
          e.key === "ArrowRight" ? scroller.scrollLeft + EMPTY_RESULT_SCROLL_STEP_PX :
          e.key === "ArrowLeft" ? scroller.scrollLeft - EMPTY_RESULT_SCROLL_STEP_PX :
          e.key === "End" ? scroller.scrollWidth :
          e.key === "Home" ? 0 : null;
        if (target === null) return;
        e.preventDefault();
        e.stopPropagation();
        scroller.scrollLeft = target;
      } : undefined}
      onContextMenuCapture={(e) => {
        e.preventDefault();
        lastContextMenuPos.current = { x: e.clientX, y: e.clientY };
      }}
    >
      <DataEditor
        width="100%"
        height="100%"
        columns={gridColumns}
        rows={data.length}
        getCellContent={getCellContent}
        drawHeader={(args) => {
          const { ctx, column, theme, rect } = args;
          
          // Draw background
          ctx.fillStyle = theme.bgHeader;
          ctx.fillRect(rect.x, rect.y, rect.width, rect.height);

          // Draw bottom border
          ctx.strokeStyle = theme.borderColor;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(rect.x, rect.y + rect.height - 0.5);
          ctx.lineTo(rect.x + rect.width, rect.y + rect.height - 0.5);
          ctx.stroke();

          // Draw right border (column separator)
          ctx.beginPath();
          ctx.moveTo(rect.x + rect.width - 0.5, rect.y);
          ctx.lineTo(rect.x + rect.width - 0.5, rect.y + rect.height);
          ctx.stroke();

          // Draw text with clipping to avoid overflow
          ctx.save();
          ctx.beginPath();
          ctx.rect(rect.x, rect.y, rect.width - 8, rect.height);
          ctx.clip();

          const padding = theme.cellHorizontalPadding;
          const textY = rect.y + rect.height / 2;
          ctx.textBaseline = "middle";
          ctx.font = theme.headerFontStyle;

          const title = column.title;
          const HEADER_PREFIX_REGEX = /^(123|A·Z|🕑|\{\}|bool|01)[🔑🔗∞]*\s+/;
          const match = title.match(HEADER_PREFIX_REGEX);

          if (match) {
            const prefix = match[0];
            const rest = title.substring(prefix.length);

            // Draw blue prefix
            ctx.fillStyle = theme.linkColor;
            ctx.textAlign = "left";
            ctx.fillText(prefix, rect.x + padding, textY);

            // Draw default color rest of title
            const prefixWidth = ctx.measureText(prefix).width;
            ctx.fillStyle = theme.textHeader;
            ctx.fillText(rest, rect.x + padding + prefixWidth, textY);
          } else {
            ctx.fillStyle = theme.textHeader;
            ctx.textAlign = "left";
            ctx.fillText(title, rect.x + padding, textY);
          }

          ctx.restore();
          return true;
        }}
        onCellEdited={(cell, newValue) => {
          if (isReadOnly) return;
          const edited = editedCellValue((newValue as EditableGridCell).data);
          if (edited === undefined) return;
          if (onCellEdited) {
            const [colIdx, rowIdx] = cell;
            onCellEdited(rowIdx, columns[colIdx], edited);
          }
        }}
        onCellContextMenu={(cell) => {
          if (onCellContextMenu) {
            const [colIdx, rowIdx] = cell;
            const { x, y } = lastContextMenuPos.current;
            onCellContextMenu(rowIdx, colIdx, { clientX: x, clientY: y });
          }
        }}
        onCellClicked={(cell) => {
          const [colIdx, rowIdx] = cell;
          const col = columns[colIdx];
          const val = data[rowIdx]?.[col];

          // Binary cell click → preview
          if (onBinaryCellClick && val != null && (binaryColumns.has(col) || isBinaryValue(val))) {
            const bytes = toNormalizedBytes(val);
            if (bytes !== null) {
              onBinaryCellClick(rowIdx, col, bytes, detectFileType(bytes), typeof val === "string" ? val : undefined);
            }
          }
        }}
        gridSelection={gridSelection}
        onGridSelectionChange={onGridSelectionChange}
        theme={gridTheme}
        rowMarkers={rowMarkers}
        rowHeight={34}
        smoothScrollX={true}
        smoothScrollY={true}
        getCellsForSelection={true}
        editOnType={true}
        onPaste={true}
        onColumnResize={(col, newWidth) => {
          if (onColumnResized) onColumnResized(col.id as string, newWidth);
        }}
        onHeaderClicked={(colIdx) => {
          if (onHeaderClicked) onHeaderClicked(colIdx);
        }}
        onItemHovered={(args) => {
          const colIdx = args.location[0];
          if (args.kind === "header") {
            if (hoveredHeader?.colIdx !== colIdx || hoveredHeader?.bounds !== args.bounds) {
              setHoveredHeader({ colIdx, bounds: args.bounds });
            }
          } else if (hoveredHeader !== null) {
            setHoveredHeader(null);
          }
        }}
        onColumnMoved={(from, to) => {
          if (onColumnMoved) onColumnMoved(from, to);
        }}
        customRenderers={[fkCellRenderer]}
        provideEditor={(cell) => {
          // FK column (CustomCell): edit as plain text input
          if (cell.kind === GridCellKind.Custom && isFkCellData(cell.data) && !isReadOnly) {
            return FkTextEditor;
          }
          // Date/time cells by italic styling in getCellContent
          if (cell.kind === GridCellKind.Text && cell.themeOverride?.baseFontStyle?.includes("italic")) {
             return (props) => {
                const { value, onChange, onFinishedEditing } = props;
                if (value.kind !== GridCellKind.Text) return null;

                let dateVal = String(value.data || "");
                if (dateVal && !dateVal.includes("T") && dateVal.includes("-")) {
                  dateVal = dateVal.replace(" ", "T").substring(0, 16);
                }
                return (
                  <div className="w-full h-full bg-[var(--surface-base)] p-1 flex items-center">
                    <input 
                      type="datetime-local" 
                      value={dateVal}
                      onChange={e => onChange({ ...value, kind: GridCellKind.Text, data: e.target.value.replace("T", " "), displayData: e.target.value.replace("T", " ") })}
                      onKeyDown={e => { if (e.key === "Enter") onFinishedEditing(); }}
                      onBlur={() => onFinishedEditing()}
                      autoFocus
                      className="w-full bg-transparent text-[var(--neutral-12)] outline-none border-none text-[13px] font-mono"
                    />
                  </div>
                );
             };
          }
          return undefined;
        }}
        ref={editorRef}
      />

      {hoveredHeader !== null && (() => {
        const col = columns[hoveredHeader.colIdx];
        const type = columnTypes?.[col] ?? inferColumnType(data, col) ?? "varchar";
        const b = hoveredHeader.bounds;
        const fk = fkCols.get(col);
        const schemaCol = tableSchema?.columns?.find(c => c.name === col);
        return (
          <div
            className="fixed z-50 px-2.5 py-1.5 text-xs rounded shadow-lg pointer-events-none"
            style={{
              left: `${b.x}px`,
              top: `${b.y + b.height + 2}px`,
              background: "var(--surface-raised, #1e1e2e)",
              color: "var(--neutral-12, #e6e9f2)",
              border: "1px solid var(--neutral-6, #363a3f)",
              maxWidth: "320px",
              whiteSpace: "nowrap",
            }}
          >
            <div className="font-semibold text-[13px]">{col}</div>
            <div className="flex items-center gap-1" style={{ color: "var(--accent-11, #93b8fc)" }}>
              {type}
              {schemaCol?.nullable === false && (
                <span style={{ color: "var(--danger-11, #ff6369)" }}> NOT NULL</span>
              )}
            </div>
            {schemaCol?.default !== null && schemaCol?.default !== undefined && (
              <div style={{ color: "var(--neutral-11, #9aa3bd)" }}>
                default: {schemaCol.default}
              </div>
            )}
            {fk !== undefined && (
              <div style={{ color: "var(--neutral-11, #9aa3bd)" }}>
                FK → {fk.refTable}({fk.refColumns.join(", ")})
              </div>
            )}
          </div>
        );
      })()}
    </div>
  );
});
