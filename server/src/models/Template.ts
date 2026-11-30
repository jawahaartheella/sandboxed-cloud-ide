import { Schema, model, Document } from 'mongoose';

export interface ITemplateFile {
  name: string;
  path: string;
  type: 'file' | 'folder';
  content?: string;
  language?: string;
}

export interface ITemplate extends Document {
  name: string;
  slug: string;
  description: string;
  dockerImage: string;
  defaultRunCommand: string;
  defaultFiles: ITemplateFile[];
  createdAt: Date;
  updatedAt: Date;
}

const TemplateSchema = new Schema<ITemplate>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    description: {
      type: String,
      default: '',
    },
    dockerImage: {
      type: String,
      required: true,
      trim: true,
    },
    defaultRunCommand: {
      type: String,
      required: true,
    },
    defaultFiles: [
      {
        name: { type: String, required: true },
        path: { type: String, required: true },
        type: { type: String, enum: ['file', 'folder'], required: true },
        content: { type: String, default: '' },
        language: { type: String, default: 'plaintext' },
      },
    ],
  },
  {
    timestamps: true,
  }
);

export const Template = model<ITemplate>('Template', TemplateSchema);
