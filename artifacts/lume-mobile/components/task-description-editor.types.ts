import type { DescriptionImage } from "@workspace/task-description";

export type TaskDescriptionEditorProps = {
  value: string;
  onChange: (value: string) => void;
  images?: DescriptionImage[];
  onSave?: (value: string) => void;
  saving?: boolean;
};
