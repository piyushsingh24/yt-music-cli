import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { Box, Text, useApp, useInput } from 'ink';
import type { AppController } from '../app/AppController.js';
import type { SortKey, SourceKind, Track } from '../types.js';
import { truncate } from '../util/format.js';
import { useTerminalSize } from './useTerminalSize.js';
import { Spinner } from './components/Spinner.js';
import { Header } from './components/Header.js';
import { SearchBar } from './components/SearchBar.js';
import { ResultsList } from './components/ResultsList.js';
import { NowPlaying } from './components/NowPlaying.js';
import { QueuePanel } from './components/QueuePanel.js';
import { HelpOverlay } from './components/HelpOverlay.js';
import { LogPanel } from './components/LogPanel.js';

const SORT_ORDER: SortKey[] = ['relevance', 'views', 'date', 'duration', 'title'];

type Mode = 'search' | 'browse';

function nextSort(current: SortKey): SortKey {
  const index = SORT_ORDER.indexOf(current);
  return SORT_ORDER[(index + 1) % SORT_ORDER.length] ?? 'relevance';
}

export function App({ controller }: { controller: AppController }) {
  const snapshot = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );
  const { exit } = useApp();
  const { columns, rows } = useTerminalSize();

  const [mode, setMode] = useState<Mode>('search');
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const [source, setSource] = useState<SourceKind>('youtube');
  const [sort, setSort] = useState<SortKey>('relevance');
  const [selected, setSelected] = useState(0);
  const [queueCursor, setQueueCursor] = useState(0);
  const [helpVisible, setHelpVisible] = useState(false);
  const [showLogs, setShowLogs] = useState(false);
  const [logLines, setLogLines] = useState<readonly string[]>([]);
  const exiting = useRef(false);
  const modeRef = useRef<Mode>('search');
  const queryRef = useRef('');
  const cursorRef = useRef(0);

  const width = Math.max(40, columns);

  const switchMode = useCallback((next: Mode) => {
    modeRef.current = next;
    setMode(next);
  }, []);

  const updateInput = useCallback((nextQuery: string, nextCursor: number) => {
    const nextPosition = Math.max(0, Math.min(nextCursor, nextQuery.length));
    queryRef.current = nextQuery;
    cursorRef.current = nextPosition;
    setQuery(nextQuery);
    setCursor(nextPosition);
  }, []);

  const shutdown = useCallback(() => {
    if (exiting.current) return;
    exiting.current = true;
    void controller.quit().finally(() => {
      exit();
    });
  }, [controller, exit]);

  useEffect(() => {
    void controller.initialize();
  }, [controller]);

  useEffect(() => {
    setSelected(0);
  }, [snapshot.results]);

  useEffect(() => {
    setSelected((current) =>
      snapshot.results.length === 0
        ? 0
        : Math.min(current, snapshot.results.length - 1),
    );
  }, [snapshot.results.length]);

  useEffect(() => {
    setQueueCursor((current) =>
      snapshot.queue.length === 0 ? 0 : Math.min(current, snapshot.queue.length - 1),
    );
  }, [snapshot.queue.length]);

  useEffect(() => {
    if (!showLogs) return;
    const update = (): void => setLogLines(controller.getLogs().slice(-12));
    update();
    const timer = setInterval(update, 1_000);
    timer.unref?.();
    return () => {
      clearInterval(timer);
    };
  }, [showLogs, controller]);

  const submitSearch = useCallback(
    (nextSource: SourceKind = source, nextSort: SortKey = sort) => {
      const trimmed = queryRef.current.trim();
      if (trimmed.length === 0) return;
      setSelected(0);
      switchMode('browse');
      void controller.search(trimmed, nextSource, nextSort);
    },
    [source, sort, controller, switchMode],
  );

  const toggleSource = useCallback(
    (reSearch: boolean) => {
      const next: SourceKind = source === 'youtube' ? 'youtube-music' : 'youtube';
      setSource(next);
      if (reSearch && snapshot.resultsQuery) {
        void controller.search(snapshot.resultsQuery, next, sort);
      }
    },
    [source, snapshot.resultsQuery, sort, controller],
  );

  const cycleSort = useCallback(() => {
    const next = nextSort(sort);
    setSort(next);
    const q = snapshot.resultsQuery || query.trim();
    if (q) void controller.search(q, source, next);
  }, [sort, snapshot.resultsQuery, query, source, controller]);

  const moveSelection = useCallback(
    (delta: number) => {
      setSelected((current) => {
        if (snapshot.results.length === 0) return 0;
        return Math.max(0, Math.min(snapshot.results.length - 1, current + delta));
      });
    },
    [snapshot.results.length],
  );

  const currentResult: Track | null = snapshot.results[selected] ?? null;

  useInput(
    (input, key) => {
      if (exiting.current) return;

      if (key.ctrl && input === 'c') {
        shutdown();
        return;
      }
      if (key.ctrl && input === 'l') {
        setShowLogs((value) => !value);
        return;
      }

      if (snapshot.phase === 'error') {
        if (input === 'q') shutdown();
        else if (input === 'r') void controller.retryInitialize();
        return;
      }

      if (snapshot.phase === 'starting' || snapshot.phase === 'bootstrapping') {
        if (input === 'q') shutdown();
        return;
      }

      if (key.escape) {
        if (helpVisible) {
          setHelpVisible(false);
          return;
        }
        if (showLogs) {
          setShowLogs(false);
          return;
        }
        if (modeRef.current === 'search') {
          if (queryRef.current.length > 0) {
            updateInput('', 0);
          } else {
            switchMode('browse');
          }
        }
        return;
      }

      if (modeRef.current === 'search') {
        if (key.return) {
          submitSearch();
          return;
        }
        if (key.tab) {
          toggleSource(false);
          return;
        }
        if (key.leftArrow) {
          updateInput(queryRef.current, cursorRef.current - 1);
          return;
        }
        if (key.rightArrow) {
          updateInput(queryRef.current, cursorRef.current + 1);
          return;
        }
        // Windows Terminal reports Backspace as \x7f, which Ink maps to
        // `delete`. Treat both keys as "delete character before the cursor".
        if (key.backspace || key.delete) {
          const current = queryRef.current;
          const position = cursorRef.current;
          if (position > 0) {
            updateInput(current.slice(0, position - 1) + current.slice(position), position - 1);
          }
          return;
        }
        if (key.upArrow || key.downArrow) return;

        if (input && !key.ctrl && !key.meta) {
          const clean = input
            .replace(/[\r\n\t]/g, ' ')
            .replace(/[\u0000-\u001f\u007f]/g, '');
          if (clean.length > 0) {
            const current = queryRef.current;
            const position = cursorRef.current;
            updateInput(
              current.slice(0, position) + clean + current.slice(position),
              position + clean.length,
            );
          }
        }
        return;
      }

      // Browse mode.
      if (input === '?') {
        setHelpVisible((value) => !value);
        return;
      }
      if (key.return) {
        if (currentResult) void controller.play(currentResult);
        return;
      }
      if (input === '/') {
        switchMode('search');
        updateInput('', 0);
        return;
      }
      if (key.upArrow || input === 'k') {
        moveSelection(-1);
        return;
      }
      if (key.downArrow || input === 'j') {
        moveSelection(1);
        return;
      }
      if (input === 'a') {
        if (currentResult) void controller.enqueue(currentResult);
        return;
      }
      if (input === 'A') {
        if (snapshot.results.length > 0) void controller.enqueueMany(snapshot.results);
        return;
      }
      if (input === 'm') {
        toggleSource(true);
        return;
      }
      if (input === 's') {
        cycleSort();
        return;
      }
      if (input === ' ') {
        void controller.togglePause();
        return;
      }
      if (input === 'n') {
        void controller.playNext();
        return;
      }
      if (input === 'p') {
        void controller.playPrevious();
        return;
      }
      if (input === '+' || input === '=') {
        void controller.adjustVolume(5);
        return;
      }
      if (input === '-' || input === '_') {
        void controller.adjustVolume(-5);
        return;
      }
      if (key.leftArrow) {
        void controller.seekBy(-10);
        return;
      }
      if (key.rightArrow) {
        void controller.seekBy(10);
        return;
      }
      if (input === 'x') {
        void controller.stop();
        return;
      }
      if (input === '[') {
        setQueueCursor((current) => Math.max(0, current - 1));
        return;
      }
      if (input === ']') {
        setQueueCursor((current) =>
          Math.min(Math.max(0, snapshot.queue.length - 1), current + 1),
        );
        return;
      }
      if (input === 'o') {
        if (snapshot.queue[queueCursor]) void controller.playIndex(queueCursor);
        return;
      }
      if (input === 'd') {
        if (snapshot.queue.length > 0) controller.removeAt(queueCursor);
        return;
      }
      if (input === 'D') {
        controller.clearQueue();
        return;
      }
      if (input === 'v') {
        setShowLogs((value) => !value);
        return;
      }
      if (input === 'q') {
        shutdown();
      }
    },
    {
      isActive:
        !exiting.current &&
        snapshot.phase !== 'shutting-down' &&
        snapshot.phase !== 'stopped',
    },
  );

  const visibleResultCount = Math.max(3, Math.min(10, rows - 15));
  const resultStart = useMemo(() => {
    if (snapshot.results.length <= visibleResultCount) return 0;
    const half = Math.floor(visibleResultCount / 2);
    return Math.max(
      0,
      Math.min(selected - half, snapshot.results.length - visibleResultCount),
    );
  }, [selected, snapshot.results.length, visibleResultCount]);
  const visibleResults = snapshot.results.slice(resultStart, resultStart + visibleResultCount);

  const visibleQueueCount = Math.max(2, Math.min(5, rows - visibleResultCount - 12));
  const queueAnchor = Math.max(snapshot.currentIndex, queueCursor);
  const queueStart = useMemo(() => {
    if (snapshot.queue.length <= visibleQueueCount) return 0;
    const half = Math.floor(visibleQueueCount / 2);
    return Math.max(
      0,
      Math.min(queueAnchor - half, snapshot.queue.length - visibleQueueCount),
    );
  }, [queueAnchor, snapshot.queue.length, visibleQueueCount]);
  const visibleQueue = snapshot.queue.slice(queueStart, queueStart + visibleQueueCount);

  const footer =
    mode === 'search'
      ? 'Enter search · Tab source · Esc cancel · Ctrl+C quit'
      : 'Enter play · a queue · / search · m source · s sort · Space pause · n/p track · +/- vol · ←/→ seek · ? help · q quit';

  const booting = snapshot.phase === 'starting' || snapshot.phase === 'bootstrapping';
  const failed = snapshot.phase === 'error';

  return (
    <Box flexDirection="column" width={width} paddingX={1}>
      <Header snapshot={snapshot} source={source} sort={sort} width={width} />

      {booting ? (
        <Box flexDirection="column" marginTop={1}>
          <Spinner label={snapshot.bootMessage} />
          <Text dimColor wrap="wrap">
            First run downloads yt-dlp, mpv, and Deno into {controller.config.binDir}. Each
            binary is SHA-256 verified before it is executed.
          </Text>
          <Text dimColor>Press Ctrl+C to cancel.</Text>
        </Box>
      ) : failed ? (
        <Box flexDirection="column" marginTop={1}>
          <Text bold color="red">
            Initialization failed
          </Text>
          <Text color="red" wrap="wrap">
            {snapshot.error}
          </Text>
          {snapshot.hint ? (
            <Text dimColor wrap="wrap">
              {snapshot.hint}
            </Text>
          ) : null}
          <Text dimColor>Press r to retry, q to quit.</Text>
        </Box>
      ) : (
        <>
          <SearchBar
            active={mode === 'search'}
            query={mode === 'search' ? query : snapshot.resultsQuery || query}
            cursor={cursor}
            source={source}
            searching={snapshot.searching}
          />

          <Box marginTop={1} flexDirection="column">
            <Text bold color="cyan">
              Results{snapshot.results.length > 0 ? ` (${snapshot.results.length})` : ''}
            </Text>
            {snapshot.searching ? (
              <Spinner label="Searching..." color="yellow" />
            ) : snapshot.results.length === 0 ? (
              <Text dimColor>No results yet. Press / to search.</Text>
            ) : (
              <ResultsList
                results={visibleResults}
                selectedIndex={selected}
                start={resultStart}
                width={width}
              />
            )}
          </Box>

          <NowPlaying snapshot={snapshot} width={width} />

          <QueuePanel
            queue={visibleQueue}
            currentIndex={snapshot.currentIndex}
            cursor={queueCursor}
            start={queueStart}
            width={width}
          />

          <Text dimColor wrap="truncate">
            {truncate(footer, Math.max(10, width - 2))}
          </Text>

          {showLogs ? <LogPanel lines={logLines} width={width} /> : null}
          {helpVisible ? <HelpOverlay /> : null}
        </>
      )}

      {snapshot.phase === 'shutting-down' ? <Text dimColor>Shutting down...</Text> : null}
    </Box>
  );
}
