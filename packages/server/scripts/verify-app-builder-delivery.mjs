export async function verifyAppBuilderDelivery({
  call,
  expectRejected,
  check,
  token,
  appPath,
  targetPath,
  previousPackage,
  suffix,
}) {
  const read = async (path) => (await call(token, 'GET', path)).data;
  const put = async (path, body) => (await call(token, 'PUT', path, body)).data;
  const post = async (path, body) => (await call(token, 'POST', path, body)).data;

  const source = await read(appPath);
  const draft = structuredClone(source.draft);
  const model = draft.models.find(({ key }) => key === 'asset');
  model.fields.push({ key: 'delivery_note', label: '交付备注', type: 'text' });
  for (const policy of model.policies) {
    policy.readFields.push('delivery_note');
    policy.writeFields.push('delivery_note');
  }
  const saved = await put(appPath, { expectedRevision: source.revision, draft });
  const sourceRelease = await post(`${appPath}/publish`, { expectedRevision: saved.revision });
  const pack = await read(`${appPath}/package`);
  check(
    pack.release.version === sourceRelease.activeVersion && pack.release.checksum.length === 64,
    'exported package identifies its source release and canonical checksum',
  );

  const previewPath = `${targetPath}/package/preview`;
  const role = pack.definition.models[0].policies[0].role;
  await expectRejected(
    token,
    'POST',
    previewPath,
    { package: pack, roleBindings: { [role]: 'unavailable_qa_role' } },
    [422],
    'upgrade preflight rejects a missing target role',
  );
  const edited = structuredClone(pack);
  edited.definition.models[0].label = '内容已经改动';
  await expectRejected(
    token,
    'POST',
    previewPath,
    { package: edited },
    [422],
    'target rejects an altered application package',
  );
  const recordPath = `${targetPath}/models/asset/records`;
  const record = await post(recordPath, {
    values: { asset_code: `TARGET-${suffix}`, name: '目标环境独立记录', quantity: 2, status: 'idle' },
  });
  const preview = await post(previewPath, { package: pack });
  check(preview.validation.ok && preview.targetVersion === 1, 'target preflight checks the current deployed schema');
  const upgrade = await post(`${targetPath}/package/upgrade`, {
    package: pack,
    expectedRevision: preview.expectedRevision,
    fingerprint: preview.fingerprint,
  });
  check(
    upgrade.activeVersion === 1 && upgrade.draft.models[0].fields.some(({ key }) => key === 'delivery_note'),
    'confirmed upgrade writes the draft while the target remains on its active release',
  );
  const delivered = await post(`${targetPath}/publish`, { expectedRevision: upgrade.revision });
  const history = await read(`${targetPath}/releases`);
  check(
    delivered.activeVersion === 2 && history[0].delivery.checksum === pack.release.checksum,
    'target publication records the exact source package',
  );
  const retained = await read(`${recordPath}/${record.id}`);
  check(
    retained.values.name === '目标环境独立记录' && retained.values.delivery_note === null,
    'upgrading an installation preserves its own records',
  );
  await expectRejected(
    token,
    'POST',
    previewPath,
    { package: previousPackage },
    [409],
    'cross-environment upgrades reject previously delivered versions',
  );
}
