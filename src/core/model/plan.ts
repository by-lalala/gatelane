export interface PlanDoc {
  id: string;
  card: string;
  status: 'draft' | 'approved';
  approvedBy?: string | null;
  approvedAt?: string | null;
  body: string;
  raw: string;
  filePath: string;
  data: Record<string, any>;
}
