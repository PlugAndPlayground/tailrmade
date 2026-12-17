import React from 'react';

export function WidgetStatusOverlay({
  message,
  background = 'white',
}: {
  message: string;
  background?: string;
}) {
  if (!message) return null;
  return (
    <div
      role="status"
      style={{
        position: 'absolute',
        inset: 0,
        display: 'grid',
        placeItems: 'center',
        padding: 12,
        background,
        color: '#333',
        overflow: 'auto',
      }}
    >
      {message}
    </div>
  );
}
