import mongoose from 'mongoose';

export async function connectDB(): Promise<boolean> {
  const uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/sandboxed-cloud-ide';

  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 2500 });
    console.log('[Database] MongoDB connected successfully');
    return true;
  } catch (error: any) {
    console.warn('[Database] MongoDB unavailable (running without DB persistence):', error?.message || error);
    return false;
  }
}
