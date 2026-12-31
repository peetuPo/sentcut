-- 0002_storage_buckets.sql
-- Private storage buckets scoped strictly to per-user folders: <auth.uid()>/...

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  (
    'media',
    'media',
    false,
    524288000, -- 500 MB
    array[
      'video/mp4', 'video/webm', 'video/quicktime',
      'audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/mp4', 'audio/ogg', 'audio/aac',
      'image/png', 'image/jpeg', 'image/webp', 'image/gif'
    ]
  ),
  (
    'voice-clips',
    'voice-clips',
    false,
    26214400, -- 25 MB
    array['audio/wav', 'audio/x-wav', 'audio/mpeg', 'audio/mp4', 'audio/ogg']
  ),
  (
    'thumbnails',
    'thumbnails',
    false,
    5242880, -- 5 MB
    array['image/jpeg', 'image/png', 'image/webp']
  )
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Per-user folder isolation policies on storage.objects
create policy "Users can read own files"
  on storage.objects for select
  to authenticated
  using (
    bucket_id in ('media', 'voice-clips', 'thumbnails')
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "Users can upload to own folder"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id in ('media', 'voice-clips', 'thumbnails')
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "Users can update own files"
  on storage.objects for update
  to authenticated
  using (
    bucket_id in ('media', 'voice-clips', 'thumbnails')
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id in ('media', 'voice-clips', 'thumbnails')
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "Users can delete own files"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id in ('media', 'voice-clips', 'thumbnails')
    and (storage.foldername(name))[1] = auth.uid()::text
  );
