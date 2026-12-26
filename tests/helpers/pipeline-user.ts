import { nanoid } from 'nanoid';
import { createUser } from '@/lib/repos/user-repo';

export async function pipelineUserId() {
  return (await createUser({ email: nanoid() + '@test.local', passwordHash: 'unused', name: 'Test creator' })).id;
}
