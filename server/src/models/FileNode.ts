import { Schema, model, Document, Types } from 'mongoose';

export interface IFileNode extends Document {
  workspaceId: Types.ObjectId;
  name: string;
  path: string;
  type: 'file' | 'folder';
  parentId: Types.ObjectId | null;
  language: string;
  content: string;
  size: number;
  isExpanded: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const FileNodeSchema = new Schema<IFileNode>(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    path: {
      type: String,
      required: true,
      trim: true,
    },
    type: {
      type: String,
      enum: ['file', 'folder'],
      required: true,
    },
    parentId: {
      type: Schema.Types.ObjectId,
      ref: 'FileNode',
      default: null,
      index: true,
    },
    language: {
      type: String,
      default: 'plaintext',
    },
    content: {
      type: String,
      default: '',
    },
    size: {
      type: Number,
      default: 0,
    },
    isExpanded: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: true,
  }
);

FileNodeSchema.index({ workspaceId: 1, path: 1 }, { unique: true });

export const FileNode = model<IFileNode>('FileNode', FileNodeSchema);
