update storage.buckets
set allowed_mime_types = array[
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-m4v',
  'audio/mpeg',
  'audio/wav',
  'audio/x-wav',
  'audio/mp4',
  'audio/x-m4a',
  'audio/ogg',
  'audio/aac',
  'audio/flac',
  'audio/opus',
  'audio/webm',
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif'
]
where id = 'media';
