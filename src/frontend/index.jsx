import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Text,
  Heading,
  Strong,
  Box,
  Stack,
  Inline,
  Lozenge,
  Spinner,
  SectionMessage,
  DynamicTable,
  Form,
  FormSection,
  FormFooter,
  Label,
  Textfield,
  Button,
  RequiredAsterisk,
  HelperMessage,
  ErrorMessage,
  useConfig,
  useProductContext,
  useForm,
} from '@forge/react';
import { invoke, view } from '@forge/bridge';
import {
  PRIORITIES,
  REQUEST_TYPES,
  defaultFlatConfig,
  normalizeConfig,
} from '../constants.js';

// Band index 0..4 → Lozenge colour. Light (green) for idle teams,
// escalating to red for an overloaded one.
const BAND_APPEARANCE = ['success', 'default', 'inprogress', 'moved', 'removed'];

// ---------------------------------------------------------------------------
// VIEW — team band + per-engineer table
// ---------------------------------------------------------------------------

const TeamBand = ({ team, totals }) => (
  <Box
    padding="space.200"
    backgroundColor="color.background.neutral"
    xcss={{ borderRadius: 'border.radius.200' }}
  >
    <Stack space="space.050">
      <Text size="small">
        <Strong>Team workload</Strong>
      </Text>
      <Inline space="space.150" alignBlock="center">
        <Heading size="large">{team.band}</Heading>
        <Lozenge appearance={BAND_APPEARANCE[team.bandIndex]}>
          avg {team.score}
        </Lozenge>
      </Inline>
      <Text size="small">
        {totals.ticketCount} active{' '}
        {totals.ticketCount === 1 ? 'ticket' : 'tickets'} across{' '}
        {totals.engineerCount}{' '}
        {totals.engineerCount === 1 ? 'engineer' : 'engineers'}
      </Text>
    </Stack>
  </Box>
);

const AssigneeTable = ({ rows }) => {
  const head = {
    cells: [
      { key: 'name', content: 'Engineer', isSortable: true },
      { key: 'count', content: 'Active', isSortable: true },
      { key: 'score', content: 'Weighted score', isSortable: true },
      { key: 'band', content: 'Workload level', isSortable: true },
    ],
  };

  const tableRows = rows.map((r) => ({
    key: r.accountId,
    cells: [
      { key: 'name', content: r.name },
      { key: 'count', content: String(r.count) },
      { key: 'score', content: String(r.score) },
      {
        key: 'band',
        content: (
          <Lozenge appearance={BAND_APPEARANCE[r.bandIndex]}>{r.band}</Lozenge>
        ),
      },
    ],
  }));

  return (
    <DynamicTable
      head={head}
      rows={tableRows}
      rowsPerPage={rows.length > 10 ? 10 : undefined}
      emptyView="No engineers with active work."
    />
  );
};

const View = () => {
  const config = useConfig() || {};
  const cfg = normalizeConfig(config);
  const [state, setState] = useState({ loading: true });

  // Re-fetch whenever the saved config changes, so edits take effect with no
  // redeploy. JSON key keeps the effect from firing on every render.
  const configKey = JSON.stringify(config);

  useEffect(() => {
    let active = true;
    setState({ loading: true });
    invoke('getWorkload', { config })
      .then((res) => active && setState({ loading: false, res }))
      .catch(
        (err) =>
          active && setState({ loading: false, res: { ok: false, error: String(err) } }),
      );
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [configKey]);

  const { loading, res } = state;

  return (
    <Stack space="space.200">
      {loading && (
        <Inline space="space.100" alignBlock="center">
          <Spinner size="medium" />
          <Text>Loading active workload…</Text>
        </Inline>
      )}

      {!loading && res && !res.ok && (
        <SectionMessage title="Couldn't load workload" appearance="error">
          <Text>{res.error || 'Unknown error.'}</Text>
        </SectionMessage>
      )}

      {!loading && res && res.ok && res.rows.length === 0 && (
        <SectionMessage title="No active work" appearance="information">
          <Text>
            There are no active tickets in the source filter right now, so every
            engineer is at {cfg.bandLabels[0]}.
          </Text>
        </SectionMessage>
      )}

      {!loading && res && res.ok && res.rows.length > 0 && (
        <Stack space="space.200">
          <TeamBand team={res.team} totals={res.totals} />
          <AssigneeTable rows={res.rows} />
        </Stack>
      )}
    </Stack>
  );
};

// ---------------------------------------------------------------------------
// EDIT — config form (every weight / factor / threshold / label is editable)
// ---------------------------------------------------------------------------

// Number must parse and be ≥ 0.
const validateNonNeg = (v) => {
  const n = parseFloat(v);
  return (Number.isFinite(n) && n >= 0) || 'Enter a number ≥ 0';
};

const NumberField = ({ name, label, register, errors, validate }) => {
  const error = errors[name];
  return (
    <Box paddingBlock="space.050">
      <Label labelFor={name}>{label}</Label>
      <Textfield
        type="number"
        {...register(name, { required: true, validate: validate || validateNonNeg })}
      />
      {error && <ErrorMessage>{error.message || 'Invalid value'}</ErrorMessage>}
    </Box>
  );
};

const TextField = ({ name, label, register, errors, required = true }) => {
  const error = errors[name];
  return (
    <Box paddingBlock="space.050">
      <Label labelFor={name}>
        {label}
        {required && <RequiredAsterisk />}
      </Label>
      <Textfield {...register(name, { required })} />
      {error && <ErrorMessage>{error.message || 'Required'}</ErrorMessage>}
    </Box>
  );
};

const Edit = () => {
  const config = useConfig() || {};
  // Defaults first, saved config on top, so the form opens pre-filled and the
  // gadget works out of the box.
  const { handleSubmit, register, getValues, formState } = useForm({
    defaultValues: { ...defaultFlatConfig(), ...config },
  });
  const { errors } = formState;

  const onSubmit = (data) => {
    view.submit(data);
  };

  // Thresholds must be strictly ascending. Applied to all four fields so any
  // edit re-checks the whole sequence on submit.
  const validateAscending = () => {
    const vals = [0, 1, 2, 3].map((i) => parseFloat(getValues(`th_${i}`)));
    if (vals.some((x) => !Number.isFinite(x))) return 'All thresholds must be numbers';
    for (let i = 1; i < vals.length; i += 1) {
      if (!(vals[i] > vals[i - 1])) return 'Thresholds must be strictly ascending';
    }
    return true;
  };

  return (
    <Form onSubmit={handleSubmit(onSubmit)}>
      <FormSection>
        <Heading size="small">Source</Heading>
        <TextField
          name="filterId"
          label="Source filter id"
          register={register}
          errors={errors}
          required={false}
        />
        <HelperMessage>
          Jira filter the gadget reads. Leave blank to use the WORKLOAD_FILTER_ID
          configured for the app.
        </HelperMessage>
      </FormSection>

      <FormSection>
        <Heading size="small">Priority weights</Heading>
        {PRIORITIES.map((p) => (
          <NumberField
            key={p}
            name={`pw_${p}`}
            label={p}
            register={register}
            errors={errors}
          />
        ))}
      </FormSection>

      <FormSection>
        <Heading size="small">Request-type factors</Heading>
        {REQUEST_TYPES.map((rt) => (
          <NumberField
            key={rt.key}
            name={`rtf_${rt.key}`}
            label={rt.name}
            register={register}
            errors={errors}
          />
        ))}
        <NumberField
          name="defaultFactor"
          label="Default factor (unmapped request types)"
          register={register}
          errors={errors}
        />
        <NumberField
          name="subTaskFactor"
          label="Sub-task factor (multiplied on top)"
          register={register}
          errors={errors}
        />
      </FormSection>

      <FormSection>
        <Heading size="small">Band thresholds (ascending ceilings)</Heading>
        <HelperMessage>
          Upper bound of each band: Very Low ≤ #1, Low ≤ #2, Medium ≤ #3, High ≤ #4,
          above #4 is Very High. Must be strictly ascending.
        </HelperMessage>
        {['Very Low ceiling', 'Low ceiling', 'Medium ceiling', 'High ceiling'].map(
          (label, i) => (
            <NumberField
              key={`th_${i}`}
              name={`th_${i}`}
              label={`${i + 1}. ${label}`}
              register={register}
              errors={errors}
              validate={validateAscending}
            />
          ),
        )}
      </FormSection>

      <FormSection>
        <Heading size="small">Band labels</Heading>
        {['Very Low', 'Low', 'Medium', 'High', 'Very High'].map((label, i) => (
          <TextField
            key={`lbl_${i}`}
            name={`lbl_${i}`}
            label={`Band ${i + 1} (default: ${label})`}
            register={register}
            errors={errors}
          />
        ))}
      </FormSection>

      <FormFooter>
        <Button appearance="primary" type="submit">
          Save
        </Button>
      </FormFooter>
    </Form>
  );
};

// ---------------------------------------------------------------------------

const App = () => {
  const context = useProductContext();
  if (!context) return <Text>Loading…</Text>;
  return context.extension.entryPoint === 'edit' ? <Edit /> : <View />;
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
