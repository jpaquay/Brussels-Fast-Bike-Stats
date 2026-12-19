export interface ChatMessage {
  role: 'user' | 'model';
  text: string;
}

export interface VisualizationData {
  time: string;
  count: number;
}

export interface HistoricalReport {
  id: string;
  month: string;
  count: number;
}
