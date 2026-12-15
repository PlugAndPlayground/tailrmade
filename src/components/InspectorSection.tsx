import React from 'react';
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Stack,
  Typography,
} from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';

/** Shared heading layout for the App tab's collapsible sections. */
export function InspectorSectionSummary({
  children,
}: {
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <AccordionSummary
      sx={{
        px: 1,
        flexDirection: 'row',
        gap: 0.5,
        '& .MuiAccordionSummary-content': { my: 0.5 },
      }}
    >
      <ExpandMoreIcon
        fontSize="small"
        sx={{
          alignSelf: 'center',
          color: 'text.secondary',
          transition: 'transform 0.15s',
          transform: 'rotate(-90deg)',
          '.Mui-expanded > &': { transform: 'none' },
        }}
      />
      <Stack
        direction="row"
        sx={{ alignItems: 'center', gap: 1, flex: 1, minWidth: 0 }}
      >
        {children}
      </Stack>
    </AccordionSummary>
  );
}

interface InspectorSectionProps {
  title: string;
  /** shown beside the title, so a closed section still says what it holds */
  summary?: React.ReactNode;
  defaultExpanded?: boolean;
  /** controlled use: pass both */
  expanded?: boolean;
  onChange?: (expanded: boolean) => void;
  'data-cy'?: string;
  children: React.ReactNode;
}

/**
 * A collapsible section of the right drawer's App tab, drawn like the App
 * theme section: a disclosure triangle ahead of the title, right when closed
 * and down when open.
 */
export function InspectorSection({
  title,
  summary,
  defaultExpanded = false,
  expanded,
  onChange,
  'data-cy': dataCy,
  children,
}: InspectorSectionProps): React.ReactElement {
  return (
    <Accordion
      data-cy={dataCy}
      disableGutters
      square
      defaultExpanded={defaultExpanded}
      expanded={expanded}
      onChange={onChange && ((_event, next) => onChange(next))}
      slotProps={{ transition: { unmountOnExit: true } }}
      sx={{ bgcolor: 'background.medium', '&::before': { display: 'none' } }}
    >
      <InspectorSectionSummary>
        <Typography variant="subtitle2" sx={{ flex: 'none' }}>
          {title}
        </Typography>
        {summary}
      </InspectorSectionSummary>
      <AccordionDetails sx={{ px: 2, pt: 0.5, pb: 2 }}>
        {children}
      </AccordionDetails>
    </Accordion>
  );
}
