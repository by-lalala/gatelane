export type SpecStatus = 'draft' | 'reviewed' | 'frozen' | 'changed';

export interface SpecSection {
  title: string;
  number: number | null;
  content: string;
}

export interface Spec {
  id: string;
  title: string;
  version: number;
  status: SpecStatus;
  owner?: string | null;
  approvedBy?: string | null;
  approvedAt?: string | null;
  body: string;
  filePath: string;
  raw: string;
  data: Record<string, any>;
  sections: SpecSection[];
}
