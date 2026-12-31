import React from 'react';
import { LazyLog, ScrollFollow } from 'react-lazylog';

// react-lazylog brings react-virtualized and immutable with it, so the log
// viewer loads them only when one is shown (see logViewer.tsx).
const LogViewerContent = ({ text }: { text: string }): React.ReactElement => (
  <ScrollFollow
    startFollowing={true}
    render={({ follow, onScroll }) => (
      <LazyLog
        text={text}
        follow={follow}
        onScroll={onScroll}
        enableSearch
        caseInsensitive
        extraLines={1}
      />
    )}
  />
);

export default LogViewerContent;
