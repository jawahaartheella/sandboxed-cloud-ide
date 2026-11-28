import mongoose from 'mongoose';

export async function connectDB(): Promise<void> {
  const uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/sandboxed-cloud-ide';

  try {
    await mongoose.connect(uri);
    console.log('[Database] MongoDB connected successfully');
  } catch (error) {
    console.error('[Database] MongoDB connection error:', error);
  }
}
