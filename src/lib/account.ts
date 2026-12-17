import { supabase } from './supabase';
import { compressImage } from './images';

/** Name and picture are kept in the user's own metadata, so no table is needed. */
export interface Profile {
  name: string;
  avatarUrl: string | null;
}

/** Reads the name and the picture from a session user. */
export function readProfile(
  user: {
    user_metadata?: Record<string, unknown> | null;
  } | null,
): Profile {
  const meta = user?.user_metadata ?? {};
  const name = typeof meta.display_name === 'string' ? meta.display_name : '';
  const avatarUrl = typeof meta.avatar_url === 'string' ? meta.avatar_url : null;
  return { name, avatarUrl };
}

/** Up to two letters for the placeholder picture. */
export function initials(name: string, email: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length > 0) {
    return words
      .slice(0, 2)
      .map((word) => word[0]?.toUpperCase() ?? '')
      .join('');
  }
  return (email[0] ?? '?').toUpperCase();
}

/** Saves the name and picture on the account. */
export async function saveProfile(next: Partial<Profile>): Promise<void> {
  const data: Record<string, string | null> = {};
  if (next.name !== undefined) data.display_name = next.name.trim();
  if (next.avatarUrl !== undefined) data.avatar_url = next.avatarUrl;
  const { error } = await supabase.auth.updateUser({ data });
  if (error) throw new Error(error.message);
}

/**
 * Sends the picture to the private folder of the user and returns its public
 * link. The old file is removed so the folder holds one picture.
 */
export async function uploadAvatar(file: File, userId: string): Promise<string> {
  // An avatar shows at 96 px at most, so 256 px is plenty. This turns a 4 MB
  // phone picture into a few kilobytes before it leaves the device.
  const picture = await compressImage(file, {
    maxEdge: 256,
    square: true,
    quality: 0.86,
    maxBytes: 120 * 1024,
  });
  const extension = picture.name.split('.').pop()?.toLowerCase() ?? 'webp';
  const path = `${userId}/avatar-${Date.now()}.${extension}`;

  const { error } = await supabase.storage.from('avatars').upload(path, picture, {
    cacheControl: '3600',
    upsert: false,
    contentType: picture.type,
  });
  if (error) throw new Error(error.message);

  await supabase.storage
    .from('avatars')
    .list(userId)
    .then(({ data }) => {
      const stale = (data ?? []).filter((entry) => entry.name !== path.split('/')[1]);
      if (stale.length > 0) {
        void supabase.storage
          .from('avatars')
          .remove(stale.map((entry) => `${userId}/${entry.name}`));
      }
    });

  const { data } = supabase.storage.from('avatars').getPublicUrl(path);
  return data.publicUrl;
}
