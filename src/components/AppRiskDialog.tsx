import React, { useEffect, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { Point } from 'pixi.js';
import {
  Alert,
  Box,
  Button,
  Chip,
  Collapse,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  List,
  Paper,
  Tab,
  Tabs,
  ThemeProvider,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import MyLocationIcon from '@mui/icons-material/MyLocation';
import CodeIcon from '@mui/icons-material/Code';
import KeyIcon from '@mui/icons-material/Key';
import PublicIcon from '@mui/icons-material/Public';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import ComputerIcon from '@mui/icons-material/Computer';
import VideocamOutlinedIcon from '@mui/icons-material/VideocamOutlined';
import MicNoneOutlinedIcon from '@mui/icons-material/MicNoneOutlined';
import VolumeUpOutlinedIcon from '@mui/icons-material/VolumeUpOutlined';
import StorageIcon from '@mui/icons-material/Storage';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import CloudOutlinedIcon from '@mui/icons-material/CloudOutlined';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import ImageOutlinedIcon from '@mui/icons-material/ImageOutlined';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import EditNoteIcon from '@mui/icons-material/EditNote';
import HelpOutlineIcon from '@mui/icons-material/HelpOutlineOutlined';
import VerifiedIcon from '@mui/icons-material/Verified';
import {
  AppRisk,
  NodeRisk,
  RISK_LEVEL_ORDER,
  RiskLevel,
  collectAppRisks,
  getRiskLevel,
  highestRiskLevel,
  requiresAppRiskReview,
} from '../classes/NodeRisk';
import PPGraph from '../classes/GraphClass';
import PPNode from '../classes/NodeClass';
import { createStore } from './createStore';
import { NodeRow } from './NodeRow';
import { TagChip } from './TagChip';
import { pendingAppRun } from '../services/appExecution';
import { BackendGateway } from '../services/BackendGateway';
import InterfaceController, { ListenEvent } from '../InterfaceController';
import { getNodesBounds, smoothMoveViewport } from '../pixi/utils-pixi';
import { VISIBILITY_ACTION } from '../utils/constants_shared';
import {
  customTheme,
  getDrawerBackground,
  HELP_URL_APP_RISK_REVIEW,
  RightDrawerView,
} from '../utils/constants';
import { setStackView, useIsStackLayout } from '../utils/layoutModel';

type Review = {
  paste?: boolean;
  inspectionOnly?: boolean;
  name: string;
  risks: AppRisk[];
  resolve: (approved: boolean) => void;
};
const reviewStore = createStore<Review | null>(null);
export const APP_RISK_PANEL_WIDTH = 380;

const actionIcons: Record<string, typeof InfoOutlinedIcon> = {
  'unrestricted-code': CodeIcon,
  'api-key': KeyIcon,
  network: PublicIcon,
  'external-image': ImageOutlinedIcon,
  'dynamic-image': ImageOutlinedIcon,
  navigation: OpenInNewIcon,
  companion: ComputerIcon,
  'storage-read': StorageIcon,
  'storage-write': EditNoteIcon,
  'ai-usage': AutoAwesomeIcon,
  'atproto-read': CloudOutlinedIcon,
  camera: VideocamOutlinedIcon,
  microphone: MicNoneOutlinedIcon,
  'external-audio': VolumeUpOutlinedIcon,
};

type AccessStyle = {
  color: string;
  label: string;
  // Shown instead of `label` where a row has no width for it.
  shortLabel?: string;
  // Filled slots out of BAR_SLOTS. The two Static levels share a count.
  bars: number;
  description: string;
};

// Card titles are bare verbs listed under "This app can:". On their own, next
// to a node's name, they need the "Can" back: "Can run unsandboxed code".
function nodeActionLabel(title: string): string {
  return `Can ${title.charAt(0).toLowerCase()}${title.slice(1)}`;
}

// The one ordered scale in the panel: how well a person can judge this, from
// "nothing to judge" up to "cannot be judged at all". `severity` still decides
// what is allowed to run; it is not shown as a scale of its own.
const accessStyles: Record<RiskLevel, AccessStyle> = {
  unrestricted: {
    color: '#fd6a52',
    label: 'Unrestricted',
    bars: 3,
    description:
      "Runs code outside the sandbox. Tailrmade can't check what that code does.",
  },
  dynamic: {
    color: '#ffc247',
    label: 'Dynamic',
    bars: 2,
    description:
      'Everything it can do is listed, but some addresses or values are set while the app runs.',
  },
  static: {
    color: '#8cb8f7',
    label: 'Static',
    bars: 1,
    description:
      'Everything it can do is listed, with fixed addresses and values.',
  },
  // White rather than a lighter blue: it steps off the red-amber-blue ramp
  // instead of extending it, so it tells this apart from `static` without
  // placing it a step above.
  'loads-only': {
    color: '#ffffff',
    label: 'Static - loads only',
    shortLabel: 'loads only',
    bars: 1,
    description: 'Only loads content from the sites listed.',
  },
  none: {
    color: '#8d96ab',
    label: 'No access',
    bars: 0,
    description: 'Needs no access.',
  },
};

const BAR_SLOTS = 3;

const BAR_METRICS = {
  chip: { width: 3, height: 8, gap: '1.5px' },
  row: { width: 4, height: 12, gap: '2px' },
  headline: { width: 5, height: 16, gap: '2.5px' },
};

// Only the headline level gets its description in full, so everywhere else a
// level is named it carries the same sentence as hover text.
const accessTitle = (level: RiskLevel): string =>
  `${accessStyles[level].label}: ${accessStyles[level].description}`;

// Filled towards how little there is to go on, so the level that can't be
// judged at all carries the heaviest mark. The two Static levels fill the same
// one slot: they sit at the same place on the scale and differ by what is at
// stake, which is the colour's job here, not the count's. Empty slots stay
// drawn so every level takes the same width in a row of them.
function AccessBars({
  level,
  size = 'row',
}: {
  level: RiskLevel;
  size?: keyof typeof BAR_METRICS;
}): React.ReactElement {
  const { color, bars } = accessStyles[level];
  const { width, height, gap } = BAR_METRICS[size];
  return (
    <Box
      component="span"
      aria-hidden
      data-access-level={level}
      sx={{ display: 'inline-flex', flexShrink: 0, gap }}
    >
      {Array.from({ length: BAR_SLOTS }, (_, slot) => (
        <Box
          key={slot}
          component="span"
          sx={{
            width,
            height,
            borderRadius: '1px',
            bgcolor: slot < bars ? color : 'rgba(255, 255, 255, 0.15)',
          }}
        />
      ))}
    </Box>
  );
}

export function AccessLevel({
  level,
  variant = 'caption',
  describe = true,
}: {
  level: RiskLevel;
  variant?: 'caption' | 'subtitle2' | 'h6';
  // The headline prints the description underneath, so it does not repeat it.
  describe?: boolean;
}): React.ReactElement {
  return (
    <Box
      component="span"
      title={describe ? accessTitle(level) : undefined}
      sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}
    >
      <AccessBars level={level} size={variant === 'h6' ? 'headline' : 'row'} />
      <Typography
        variant={variant}
        sx={{ color: accessStyles[level].color, lineHeight: 1 }}
      >
        {accessStyles[level].label}
      </Typography>
    </Box>
  );
}

// An outline, not a fill: two levels that share a place on the scale are close
// in colour on purpose, and a filled chip turns that into two near-identical
// blocks at the smallest size in the panel.
function AccessChip({ level }: { level: RiskLevel }): React.ReactElement {
  const { color, label, shortLabel } = accessStyles[level];
  return (
    <Chip
      size="small"
      label={shortLabel ?? label}
      icon={<AccessBars level={level} size="chip" />}
      title={accessTitle(level)}
      data-cy="node-access-level"
      data-access-level={level}
      sx={{
        fontSize: '10px',
        color,
        bgcolor: 'transparent',
        border: `1px solid ${color}`,
        pl: 1,
        '& .MuiChip-icon': { ml: '6px', mr: '-3px' },
        '& .MuiChip-label': { pl: 0.5 },
      }}
    />
  );
}

export function useAppRiskReviewOpen(): boolean {
  const review = reviewStore.useStore();
  return !!review && !review.paste;
}

export function reviewNodePaste(count: number): Promise<boolean> {
  cancelAppRiskReview();
  return new Promise((resolve) =>
    reviewStore.set({
      name: `${count} node${count === 1 ? '' : 's'}`,
      risks: [],
      paste: true,
      resolve,
    }),
  );
}

export function cancelAppRiskReview(): void {
  const review = reviewStore.get();
  reviewStore.set(null);
  review?.resolve(false);
}

export function reviewAppRisks(
  name: string,
  risks: AppRisk[],
): Promise<boolean> {
  if (!requiresAppRiskReview(risks)) return Promise.resolve(true);
  reviewStore.get()?.resolve(false);
  return new Promise((resolve) => reviewStore.set({ name, risks, resolve }));
}

export function showCurrentAppRisks(): void {
  const pending = pendingAppRun.get();
  if (pending) {
    void pending.run().catch((error) => {
      InterfaceController.showSnackBar(`Reviewing app failed: ${error}`, {
        variant: 'error',
      });
    });
    return;
  }
  cancelAppRiskReview();
  const graph = PPGraph.currentGraph;
  reviewStore.set({
    name: graph.name,
    risks: collectAppRisks(Object.values(graph.nodes)),
    inspectionOnly: true,
    resolve: () => {},
  });
}

const requiredAccess = (risks: AppRisk[]): RiskLevel =>
  highestRiskLevel(risks.map(({ risk }) => risk));

function AppSource(): React.ReactElement {
  const source = PPGraph.currentGraph.source;
  if (!source) {
    return (
      <>
        <Typography variant="body2">Unknown publisher</Typography>
      </>
    );
  }
  const isTailrmade = source.ownerId === 'publicUser';
  if (
    !isTailrmade &&
    source.ownerId === BackendGateway.getInstance().getCurrentUserId()
  ) {
    return <Typography variant="body2">Saved in your account</Typography>;
  }
  return (
    <Box
      sx={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        columnGap: 0.75,
        overflowWrap: 'anywhere',
      }}
    >
      <Typography variant="body2" color="text.secondary">
        Published by
      </Typography>
      {isTailrmade ? (
        <Tooltip
          describeChild
          enterTouchDelay={0}
          title="Confirms that the official Tailrmade account published this app."
        >
          <Chip
            icon={<VerifiedIcon />}
            label="Tailrmade"
            aria-label="Verified Tailrmade"
            color="primary"
            size="small"
            tabIndex={0}
          />
        </Tooltip>
      ) : (
        <Typography variant="body2" sx={{ minWidth: 0 }}>
          {source.owner.name || source.ownerId}
        </Typography>
      )}
      {source.owner.email && (
        <Typography variant="caption" color="text.secondary">
          {source.owner.email}
        </Typography>
      )}
    </Box>
  );
}

const readCurrentRisks = (): AppRisk[] =>
  collectAppRisks(Object.values(PPGraph.currentGraph.nodes));

// Summary for the App inspector. The full review opens in the left panel so
// its list stays put while the right inspector shows the selected node.
export function AppRiskSummary(): React.ReactElement {
  const [risks, setRisks] = useState(readCurrentRisks);
  useEffect(() => {
    const listener = InterfaceController.addListeners(
      [
        ListenEvent.GraphChanged,
        ListenEvent.GraphConfigured,
        ListenEvent.UnsavedChanges,
      ],
      () => setRisks(readCurrentRisks()),
    );
    return () => InterfaceController.removeListener(listener);
  }, []);
  const access = requiredAccess(risks);
  const nodeCount = new Set(
    risks.flatMap(({ nodes }) => nodes.map((node) => node.id)),
  ).size;
  return (
    <Box data-cy="app-risk-summary" sx={{ bgcolor: 'background.paper' }}>
      <Box sx={{ px: 2, py: 1, color: 'text.primary' }}>App risk review</Box>
      <Box sx={{ p: 2, bgcolor: 'background.default' }}>
        <Box
          data-cy="required-access-score"
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 1,
          }}
        >
          <AccessLevel level={access} variant="subtitle2" />
          {nodeCount > 0 && (
            <Typography variant="caption" color="text.secondary">
              {`${nodeCount} ${nodeCount === 1 ? 'node' : 'nodes'} to review`}
            </Typography>
          )}
        </Box>
        <Typography variant="caption" color="text.secondary">
          {accessStyles[access].description}
        </Typography>
        <Box data-cy="app-risk-source" sx={{ mt: 1 }}>
          <AppSource />
        </Box>
        <Button
          variant="outlined"
          // The theme's secondary is the brand blue negated, a muted gold: it
          // reads as caution next to the blue the rest of the drawer uses,
          // without taking a level's colour and implying a verdict.
          color="secondary"
          startIcon={<FactCheckOutlinedIcon />}
          data-cy="open-risk-review"
          onClick={showCurrentAppRisks}
          sx={{ mt: 1.5 }}
        >
          Open review
        </Button>
      </Box>
    </Box>
  );
}

type ReviewNode = { id: string; name: string; risks: NodeRisk[] };

// The app-wide verdict at the top of the review: how much access the app
// needs and how its nodes spread over the levels.
// The headline explains its own level and nothing explains the other four, so
// every level is defined here in one place. A disclosure rather than hover
// text: the panel has a touch layout, where `title` never fires.
function AccessLegend({
  open,
  onToggle,
}: {
  open: boolean;
  onToggle: () => void;
}): React.ReactElement {
  return (
    <>
      <Button
        size="small"
        color="inherit"
        disableRipple
        aria-expanded={open}
        aria-controls="access-legend"
        data-cy="toggle-access-legend"
        onClick={onToggle}
        endIcon={
          <ExpandMoreIcon
            sx={{
              fontSize: 16,
              transform: open ? 'rotate(180deg)' : 'none',
              transition: 'transform 150ms',
            }}
          />
        }
        sx={{
          px: 0,
          minWidth: 0,
          fontWeight: 400,
          color: 'text.secondary',
          '&:hover': { bgcolor: 'transparent', color: 'text.primary' },
        }}
      >
        What do these mean?
      </Button>
      <Collapse in={open} unmountOnExit>
        <Box
          id="access-legend"
          data-cy="access-legend"
          sx={{ display: 'grid', gap: 1, pt: 0.5, pb: 0.5 }}
        >
          {[...RISK_LEVEL_ORDER].reverse().map((level) => (
            <Box
              key={level}
              data-cy="access-legend-row"
              data-access-level={level}
              sx={{ display: 'flex', gap: 1 }}
            >
              <Box sx={{ pt: '2px' }}>
                <AccessBars level={level} />
              </Box>
              <Box sx={{ minWidth: 0 }}>
                <Typography
                  variant="caption"
                  sx={{
                    display: 'block',
                    lineHeight: 1.4,
                    color: accessStyles[level].color,
                  }}
                >
                  {accessStyles[level].label}
                </Typography>
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ display: 'block', lineHeight: 1.4 }}
                >
                  {accessStyles[level].description}
                </Typography>
              </Box>
            </Box>
          ))}
        </Box>
      </Collapse>
    </>
  );
}

function AccessOverview({
  nodes,
  onInspectAll,
}: {
  nodes: ReviewNode[];
  onInspectAll: () => void;
}): React.ReactElement {
  const levels = nodes.map((node) => highestRiskLevel(node.risks));
  const access = highestRiskLevel(nodes.flatMap((node) => node.risks));
  const [legendOpen, setLegendOpen] = useState(false);
  const stacked = useIsStackLayout();
  return (
    <Box
      data-cy="required-access-score"
      sx={{
        p: 1.5,
        borderRadius: 0,
        bgcolor: 'action.hover',
        borderLeft: 3,
        borderColor: accessStyles[access].color,
      }}
    >
      <Typography variant="overline" color="text.secondary">
        Required access level
      </Typography>
      <Box>
        <AccessLevel level={access} variant="h6" describe={false} />
      </Box>
      <Typography variant="body2" color="text.secondary">
        {accessStyles[access].description}
      </Typography>
      <AccessLegend
        open={legendOpen}
        onToggle={() => setLegendOpen((shown) => !shown)}
      />
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 1,
          mt: 1,
          pt: 1,
          borderTop: 1,
          borderColor: 'divider',
        }}
      >
        <Box sx={{ display: 'flex', gap: 1.5 }}>
          {[...RISK_LEVEL_ORDER].reverse().map((level) => {
            const count = levels.filter((item) => item === level).length;
            return (
              count > 0 && (
                <Box
                  key={level}
                  component="button"
                  type="button"
                  aria-expanded={legendOpen}
                  aria-controls="access-legend"
                  onClick={() => setLegendOpen((shown) => !shown)}
                  title={`${count} ${count === 1 ? 'node' : 'nodes'} \u2014 ${accessTitle(level)}`}
                  sx={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 0.5,
                    p: 0,
                    border: 0,
                    bgcolor: 'transparent',
                    color: 'inherit',
                    font: 'inherit',
                    cursor: 'pointer',
                  }}
                >
                  <AccessBars level={level} />
                  <Typography variant="caption" sx={{ lineHeight: 1 }}>
                    {count}
                  </Typography>
                </Box>
              )
            );
          })}
        </Box>
        {nodes.length > 0 && (
          <Button
            size="small"
            color="inherit"
            startIcon={<MyLocationIcon />}
            data-cy="inspect-all-risk-nodes"
            onClick={onInspectAll}
          >
            {stacked ? 'Show' : 'Inspect'} all {nodes.length}
          </Button>
        )}
      </Box>
    </Box>
  );
}

type AppAction = { risk: NodeRisk; destinations: AppRisk[] };

// Kinds whose target is a place (an address, a key, saved data or an AI
// provider), so an unresolved one can say it is chosen while running.
// Unsandboxed code has no address to choose.
const DESTINATION_KINDS = new Set([
  'network',
  'dynamic-content',
  'navigation',
  'api-key',
  'external-image',
  'external-audio',
  'dynamic-image',
  'external-html',
  'storage-read',
  'storage-write',
  'ai-usage',
  'atproto-read',
]);

const claimBreadth = (risk: NodeRisk): number =>
  (risk.resolved ? 0 : 2) + (risk.target === undefined ? 1 : 0);

// One card per action, so its description shows once even when many
// destinations need it.
function groupActions(risks: AppRisk[]): AppAction[] {
  const byKind = new Map<string, AppAction>();
  for (const appRisk of risks) {
    const key = `${appRisk.risk.kind}|${appRisk.risk.severity}`;
    const entry = byKind.get(key) ?? { risk: appRisk.risk, destinations: [] };
    // The card's level and description come from its broadest claim: one set
    // while running, then one without a target ("anything saved").
    if (claimBreadth(appRisk.risk) > claimBreadth(entry.risk)) {
      entry.risk = appRisk.risk;
    }
    entry.destinations.push(appRisk);
    byKind.set(key, entry);
  }
  return [...byKind.values()];
}

// Nodes of one type share a row, so twenty HTML Renderers stay one line.
// The row names the nodes themselves, which mean something to whoever opens
// the app: "Draw plot, Sketch plot, +3".
function describeNodes(nodes: PPNode[]): string {
  const shown = [...new Set(nodes.map((node) => node.name))].slice(0, 2);
  const rest = nodes.filter((node) => !shown.includes(node.name)).length;
  return [...shown, ...(rest ? [`+${rest}`] : [])].join(', ');
}

function NodeTypeRows({
  nodes,
  onInspect,
}: {
  nodes: AppRisk['nodes'];
  onInspect: (ids: string[]) => void;
}): React.ReactElement {
  const byType = new Map<string, PPNode[]>();
  for (const { id } of nodes) {
    const node = PPGraph.currentGraph.nodes[id];
    if (node) byType.set(node.type, [...(byType.get(node.type) ?? []), node]);
  }
  return (
    <List dense disablePadding>
      {[...byType.values()].map((typeNodes) => (
        <NodeRow
          key={typeNodes[0].type}
          node={typeNodes[0]}
          compact
          label={describeNodes(typeNodes)}
          title={typeNodes.map((node) => node.id).join('\n')}
          data-cy="risk-node-type"
          onClick={() => onInspect(typeNodes.map((node) => node.id))}
        />
      ))}
    </List>
  );
}

function ActionGroup({
  risk,
  destinations,
  onInspect,
}: AppAction & { onInspect: (ids: string[]) => void }): React.ReactElement {
  const level = getRiskLevel(risk);
  const Icon = actionIcons[risk.kind] ?? InfoOutlinedIcon;
  const stacked = useIsStackLayout();
  const ids = [
    ...new Set(destinations.flatMap(({ nodes }) => nodes.map((n) => n.id))),
  ];
  return (
    <Box
      role="group"
      aria-label={risk.title}
      data-cy="risk-details"
      data-risk-kind={risk.kind}
      data-risk-severity={risk.severity}
      tabIndex={-1}
      sx={{
        outline: 'none',
        scrollMarginTop: 8,
        mb: 1.5,
        borderRadius: 0,
        bgcolor: 'action.hover',
        borderLeft: 3,
        borderColor: accessStyles[level].color,
        overflowWrap: 'anywhere',
      }}
    >
      <Box sx={{ p: 1.5, pb: 1 }}>
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 1,
          }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Icon sx={{ fontSize: 16, color: accessStyles[level].color }} />
            <AccessLevel level={level} />
          </Box>
          <Button
            size="small"
            color="inherit"
            startIcon={<MyLocationIcon />}
            data-cy="inspect-risk-group"
            onClick={() => onInspect(ids)}
          >
            {stacked ? 'Show' : 'Inspect'} {ids.length}
          </Button>
        </Box>
        <Typography sx={{ fontWeight: 600 }}>{risk.title}</Typography>
        {risk.consequences.length > 0 && (
          <Box
            data-cy="risk-consequences"
            sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 0.75 }}
          >
            {risk.consequences.map((consequence) => (
              <TagChip
                key={consequence}
                label={consequence}
                data-cy="risk-consequence"
              />
            ))}
          </Box>
        )}
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
          {risk.description}
        </Typography>
      </Box>
      <Box sx={{ px: 1, pb: 1 }}>
        {destinations.map(({ risk: destination, nodes }) => (
          <Box key={destination.id} data-cy="risk-destination">
            {(destination.target ||
              (!destination.resolved &&
                DESTINATION_KINDS.has(destination.kind))) && (
              <Typography
                variant="body2"
                data-cy="risk-destination-label"
                sx={{
                  fontWeight: 600,
                  px: 0.5,
                  pt: 1,
                  pb: 0.5,
                  ...(!destination.resolved && {
                    fontWeight: 400,
                    fontStyle: 'italic',
                    color: 'text.secondary',
                  }),
                }}
              >
                {destination.target ?? 'Chosen while the app runs'}
              </Typography>
            )}
            <NodeTypeRows nodes={nodes} onInspect={onInspect} />
          </Box>
        ))}
      </Box>
    </Box>
  );
}

export function AppRiskDialog({
  canvasElement,
  dashboardVisible,
}: {
  canvasElement?: HTMLDivElement | null;
  dashboardVisible: boolean;
}): React.ReactElement | null {
  const review = reviewStore.useStore();
  const pending = pendingAppRun.useStore();
  const [starting, setStarting] = useState(false);
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<'actions' | 'nodes'>('actions');
  const [inspection, setInspection] = useState<string[]>([]);
  const [panelElement, setPanelElement] = useState<HTMLDivElement | null>(null);
  const stacked = useIsStackLayout();
  const nodes = useMemo(() => {
    const nodesById = new Map<string, ReviewNode>();
    for (const { risk, nodes } of review?.risks ?? []) {
      for (const node of nodes) {
        const entry = nodesById.get(node.id) ?? { ...node, risks: [] };
        entry.risks.push(risk);
        nodesById.set(node.id, entry);
      }
    }
    return [...nodesById.values()].map((node) => ({
      ...node,
      searchText: [
        node.name,
        node.id,
        ...node.risks.flatMap((risk) => [risk.title, risk.target ?? '']),
      ]
        .join(' ')
        .toLowerCase(),
    }));
  }, [review]);
  const actions = useMemo(
    () =>
      groupActions(review?.risks ?? []).map((group) => ({
        ...group,
        searchText: [
          group.risk.title,
          ...group.destinations.flatMap(({ risk, nodes }) => [
            risk.target ?? '',
            ...nodes.flatMap((node) => [
              node.name,
              node.id,
              PPGraph.currentGraph.nodes[node.id]?.getName() ?? '',
            ]),
          ]),
        ]
          .join(' ')
          .toLowerCase(),
      })),
    [review],
  );
  useEffect(() => {
    setSearch('');
    setTab('actions');
    setInspection(nodes.map((node) => node.id));
  }, [review, nodes]);
  useEffect(() => {
    if (review && !review.paste && !dashboardVisible) {
      InterfaceController.toggleLeftSideDrawer(VISIBILITY_ACTION.CLOSE);
    }
  }, [review, dashboardVisible]);
  useEffect(() => {
    if (!review || review.paste || dashboardVisible || !panelElement) return;
    const frameSelection = () => {
      const graph = PPGraph.currentGraph;
      // inspected nodes may have been deleted since
      const targets = inspection.map((id) => graph.nodes[id]).filter(Boolean);
      if (!targets.length) return;
      const panel = panelElement.getBoundingClientRect();
      const canvas = canvasElement?.getBoundingClientRect();
      const left = stacked ? 0 : Math.max(panel.right, canvas?.left ?? 0);
      const right = stacked
        ? window.innerWidth
        : Math.min(window.innerWidth, canvas?.right ?? window.innerWidth);
      const bottom = stacked ? panel.top : window.innerHeight;
      const bounds = getNodesBounds(targets);
      const scale = Math.min(
        1,
        Math.max(1, right - left - 48) / Math.max(1, bounds.width),
        Math.max(1, bottom - 48) / Math.max(1, bounds.height),
      );
      // Center the selection in the canvas area not covered by the review panel.
      smoothMoveViewport(
        new Point(
          bounds.x +
            bounds.width / 2 -
            ((left + right) / 2 - window.innerWidth / 2) / scale,
          bounds.y +
            bounds.height / 2 -
            (bottom / 2 - window.innerHeight / 2) / scale,
        ),
        scale,
      );
    };
    frameSelection();
    const observer = new ResizeObserver(frameSelection);
    observer.observe(panelElement);
    if (canvasElement) observer.observe(canvasElement);
    window.addEventListener('resize', frameSelection);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', frameSelection);
    };
  }, [
    review,
    inspection,
    stacked,
    panelElement,
    canvasElement,
    dashboardVisible,
  ]);
  if (!review) {
    if (!pending) return null;
    return (
      <Box
        data-cy="app-not-running"
        sx={{
          position: 'fixed',
          pointerEvents: 'auto',
          bottom: 54,
          left: '50%',
          transform: 'translateX(-50%)',
          zIndex: 1400,
          width: 'max-content',
          maxWidth: 'calc(100% - 16px)',
          display: 'flex',
          alignItems: 'center',
          gap: 2,
          px: 2,
          py: 1,
          bgcolor: 'background.paper',
          border: 1,
          borderColor: 'divider',
          borderRadius: 0,
          boxShadow: 2,
        }}
      >
        <Typography
          variant="body2"
          sx={{ minWidth: 0, overflowWrap: 'anywhere' }}
        >
          {pending.name}: some nodes are paused until you review them
        </Typography>
        <Button
          variant="contained"
          startIcon={<FactCheckOutlinedIcon />}
          data-cy="start-app"
          disabled={starting}
          sx={{ flexShrink: 0 }}
          onClick={async () => {
            setStarting(true);
            try {
              await pending.run();
            } catch (error) {
              InterfaceController.showSnackBar(
                `Starting app failed: ${error}`,
                { variant: 'error' },
              );
            } finally {
              setStarting(false);
            }
          }}
        >
          Review risks
        </Button>
      </Box>
    );
  }
  const finish = (approved: boolean): void => {
    reviewStore.set(null);
    review.resolve(approved);
  };
  const query = search.trim().toLowerCase();
  const matchingNodes = nodes.filter((node) => node.searchText.includes(query));
  const matchingActions = actions.filter((group) =>
    group.searchText.includes(query),
  );
  const showAction = (risk: NodeRisk): void => {
    // render the actions tab now so the card exists to scroll to
    flushSync(() => {
      setSearch('');
      setTab('actions');
    });
    const card = document.querySelector<HTMLElement>(
      `[data-cy="risk-details"][data-risk-kind="${risk.kind}"][data-risk-severity="${risk.severity}"]`,
    )!;
    card.scrollIntoView({ block: 'start', behavior: 'smooth' });
    card.focus({ preventScroll: true });
    card.animate(
      [
        { boxShadow: `0 0 0 2px ${accessStyles[getRiskLevel(risk)].color}` },
        { boxShadow: '0 0 0 2px transparent' },
      ],
      { duration: 1500, easing: 'ease-in' },
    );
  };
  const inspectNodes = (ids: string[]): void => {
    const targets = ids
      .map((id) => PPGraph.currentGraph.nodes[id])
      .filter(Boolean);
    if (!targets.length) return;
    InterfaceController.toggleAppView(VISIBILITY_ACTION.CLOSE);
    InterfaceController.toggleShowDashboard(VISIBILITY_ACTION.CLOSE);
    setStackView('graph');
    InterfaceController.setRightDrawerView(RightDrawerView.GRAPH);
    PPGraph.currentGraph.selection.selectNodes(targets, false);
    setInspection(ids);
  };
  const content = (
    <>
      <DialogTitle component="div" sx={{ overflowWrap: 'anywhere' }}>
        {!review.paste && (
          <Typography
            variant="overline"
            color="text.secondary"
            sx={{ display: 'block', lineHeight: 1.5 }}
          >
            {review.inspectionOnly ? 'Risk review' : 'Review before running'}
          </Typography>
        )}
        <Typography id="app-risk-title" component="h2" variant="h6">
          {review.paste ? `Paste ${review.name}?` : review.name}
        </Typography>
        {!review.paste && (
          <Box data-cy="app-risk-source" sx={{ mt: 0.5 }}>
            <AppSource />
          </Box>
        )}
      </DialogTitle>
      <DialogContent dividers>
        {review.paste ? (
          <Alert severity="info" role="note">
            Pasted nodes can run code, use your saved data and contact other
            sites. They may run right away if this app is running. Only paste
            from sources you trust.
          </Alert>
        ) : (
          <>
            <AccessOverview
              nodes={nodes}
              onInspectAll={() => inspectNodes(nodes.map((node) => node.id))}
            />
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
              {review.risks.some(
                ({ risk }) => risk.kind === 'unrestricted-code',
              )
                ? "The list below comes from the app's nodes. Unsandboxed code can do more than what's listed, so only run it if you trust the publisher."
                : "The list below comes from the app's nodes. Check it matches what the app is meant to do."}{' '}
              <Box
                component="a"
                href={HELP_URL_APP_RISK_REVIEW}
                target="_blank"
                rel="noopener noreferrer"
                data-cy="risk-help-link"
                sx={{
                  color: 'inherit',
                  whiteSpace: 'nowrap',
                  textDecoration: 'underline dotted',
                  textUnderlineOffset: 3,
                  '&:hover': { color: 'text.primary' },
                }}
              >
                <HelpOutlineIcon
                  sx={{ fontSize: 13, verticalAlign: '-2px', mr: '2px' }}
                />
                How access is decided
              </Box>
            </Typography>
            <Tabs
              value={tab}
              onChange={(_, value) => setTab(value)}
              variant="fullWidth"
              sx={{ mt: 1, borderBottom: 1, borderColor: 'divider' }}
            >
              <Tab
                value="actions"
                label={`Access (${actions.length})`}
                data-cy="risk-actions-tab"
              />
              <Tab
                value="nodes"
                label={`Nodes (${nodes.length})`}
                data-cy="risk-nodes-tab"
              />
            </Tabs>
            <TextField
              fullWidth
              size="small"
              label="Find a node or action"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              sx={{ my: 1.5 }}
            />
            {tab === 'actions' ? (
              <>
                {matchingActions.length > 0 && (
                  <Typography
                    variant="overline"
                    color="text.secondary"
                    component="h3"
                    sx={{ display: 'block', lineHeight: 2 }}
                  >
                    This app can:
                  </Typography>
                )}
                {matchingActions.map((group) => (
                  <ActionGroup
                    key={group.risk.id}
                    risk={group.risk}
                    destinations={group.destinations}
                    onInspect={inspectNodes}
                  />
                ))}
                {!matchingActions.length && (
                  <Typography variant="body2" color="text.secondary">
                    {actions.length
                      ? 'No matching actions'
                      : 'Nothing to review'}
                  </Typography>
                )}
              </>
            ) : (
              <List dense disablePadding>
                {matchingNodes.map((node) => {
                  const graphNode = PPGraph.currentGraph.nodes[node.id];
                  if (!graphNode) return null;
                  return (
                    <NodeRow
                      key={node.id}
                      node={graphNode}
                      aria-label={`Go to node ${node.name}`}
                      aria-describedby={`risk-actions-${node.id}`}
                      data-cy="go-to-risk-node"
                      data-node-id={node.id}
                      onClick={() => inspectNodes([node.id])}
                      tags={<AccessChip level={highestRiskLevel(node.risks)} />}
                      subtitle={
                        <Box id={`risk-actions-${node.id}`}>
                          {node.risks.map((risk) => (
                            <Box
                              key={risk.id}
                              component="span"
                              role="link"
                              tabIndex={0}
                              title="Show this action"
                              data-cy="node-action"
                              data-risk-kind={risk.kind}
                              data-risk-severity={risk.severity}
                              // the row behind it inspects the node instead
                              onMouseDown={(event) => event.stopPropagation()}
                              onClick={(event) => {
                                event.stopPropagation();
                                showAction(risk);
                              }}
                              onKeyDown={(event) => {
                                if (event.key !== 'Enter') return;
                                event.stopPropagation();
                                showAction(risk);
                              }}
                              sx={{
                                display: 'block',
                                width: 'fit-content',
                                cursor: 'pointer',
                                textDecoration: 'underline dotted',
                                textUnderlineOffset: 3,
                                '&:hover, &:focus-visible': {
                                  opacity: 1,
                                  color: 'text.primary',
                                  textDecorationStyle: 'solid',
                                },
                              }}
                            >
                              {nodeActionLabel(risk.title)}
                              {risk.target && ` · ${risk.target}`}
                            </Box>
                          ))}
                        </Box>
                      }
                    />
                  );
                })}
                {!matchingNodes.length && (
                  <Typography variant="body2" color="text.secondary">
                    {nodes.length ? 'No matching nodes' : 'Nothing to review'}
                  </Typography>
                )}
              </List>
            )}
          </>
        )}
      </DialogContent>
      <DialogActions sx={{ flexShrink: 0, flexWrap: 'wrap' }}>
        <Button
          color="inherit"
          onClick={() => {
            if (!review.paste && !review.inspectionOnly)
              inspectNodes(nodes.map((node) => node.id));
            finish(false);
          }}
          autoFocus
        >
          {review.paste
            ? 'Cancel'
            : review.inspectionOnly
              ? 'Close'
              : 'Keep inspecting'}
        </Button>
        {!review.inspectionOnly && (
          <Button
            variant="contained"
            startIcon={<PlayArrowIcon />}
            onClick={() => finish(true)}
            data-cy={review.paste ? 'confirm-node-paste' : 'run-reviewed-app'}
          >
            {review.paste ? 'Paste nodes' : 'Run app'}
          </Button>
        )}
      </DialogActions>
    </>
  );
  if (!review.paste && !dashboardVisible) {
    return (
      <ThemeProvider theme={customTheme}>
        <Paper
          ref={setPanelElement}
          role="dialog"
          aria-modal={false}
          aria-labelledby="app-risk-title"
          data-cy="app-risk-dialog"
          elevation={0}
          sx={{
            bgcolor: getDrawerBackground().hex(),
            position: stacked ? 'fixed' : 'relative',
            zIndex: stacked ? 20 : 'auto',
            pointerEvents: 'auto',
            flex: `0 0 ${APP_RISK_PANEL_WIDTH}px`,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            ...(stacked
              ? {
                  left: 8,
                  bottom: 54,
                  top: '52%',
                  overflowY: 'auto',
                  '& .MuiDialogActions-root': {
                    position: 'sticky',
                    bottom: 0,
                    bgcolor: 'inherit',
                  },
                }
              : { height: '100dvh' }),
            width: stacked ? 'calc(100% - 16px)' : APP_RISK_PANEL_WIDTH,
            border: 1,
            borderColor: 'divider',
            // a pending run gets the accent, browsing risks later does not
            ...(!review.inspectionOnly && {
              borderTop: 3,
              borderTopColor: accessStyles[requiredAccess(review.risks)].color,
            }),
            '& .MuiDialogTitle-root': { px: 2, py: 1 },
            '& .MuiDialogContent-root': {
              px: 2,
              ...(stacked && { flex: 'none', overflowY: 'visible' }),
            },
          }}
        >
          {content}
        </Paper>
      </ThemeProvider>
    );
  }
  return (
    <ThemeProvider theme={customTheme}>
      <Dialog
        open
        onClose={() => finish(false)}
        fullWidth
        maxWidth="sm"
        aria-labelledby="app-risk-title"
        data-cy={review.paste ? 'node-paste-dialog' : 'app-risk-dialog'}
        sx={{
          zIndex: 1500,
          '& .MuiDialog-paper': {
            bgcolor: getDrawerBackground().hex(),
            backgroundImage: 'none',
            m: { xs: 2, sm: 4 },
            width: { xs: 'calc(100% - 32px)', sm: 'calc(100% - 64px)' },
          },
        }}
      >
        {content}
      </Dialog>
    </ThemeProvider>
  );
}
