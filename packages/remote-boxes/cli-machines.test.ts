import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { CliMachines, IMAGE_PARAMETER, checkConfiguration, checkSubnetIds, classifyCliError, cliEnvironment, runCliIn, cliArguments, parseDisks, parseMachines, parseScriptResult, parseSpotRequests, runInstancesArguments, selectionArguments, sendCommandArguments } from './cli-machines.ts';
import { MachineError } from './machines.ts';

const fixture = (name: string) => JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', `${name}.json`), 'utf8'));
const configuration = { profile: 'person-profile', region: 'xx-test-1' };
const launch = { imageId: 'ami-0aaaaaaaaaaaaaaa1', type: 'm7g.xlarge', subnetId: 'subnet-1', securityGroupId: 'sg-1', instanceProfile: 'box-profile', diskGb: 150, market: 'spot' as const,
  tags: { 'act:box': 'box-1', Name: 'act-box-box1' }, launchToken: 'token-1' };

test('every call names its profile and region and asks for JSON', () => {
  assert.deepEqual(cliArguments(configuration, 'ec2', 'stop-instances', ['--instance-ids', 'i-1']), ['ec2', 'stop-instances', '--instance-ids', 'i-1', '--output', 'json', '--profile', 'person-profile', '--region', 'xx-test-1']);
  assert.throws(() => new CliMachines({ profile: 'a b', region: 'xx-test-1' }), /profile/);
  assert.throws(() => new CliMachines({ profile: 'p', region: 'somewhere' }), /region/);
  assert.throws(() => new CliMachines({ ...configuration, executable: 'aws; rm' }), /plain path/);
});

test('BOX-CREATE-01/02, BOX-SPOT-01: the launch is one machine with IMDSv2 only, an encrypted gp3 disk that outlives it, shutdown means stop, tags and a persistent spot request that stops', () => {
  const argv = runInstancesArguments(launch, '/dev/sda1'), value = (flag: string) => argv[argv.indexOf(flag) + 1];
  assert.equal(value('--count'), '1'); assert.equal(value('--instance-initiated-shutdown-behavior'), 'stop'); assert.equal(value('--client-token'), 'token-1');
  assert.deepEqual(JSON.parse(value('--metadata-options')), { HttpTokens: 'required', HttpEndpoint: 'enabled', HttpPutResponseHopLimit: 1 });
  assert.deepEqual(JSON.parse(value('--block-device-mappings')), [{ DeviceName: '/dev/sda1', Ebs: { VolumeSize: 150, VolumeType: 'gp3', Encrypted: true, DeleteOnTermination: false } }]);
  assert.deepEqual(JSON.parse(value('--iam-instance-profile')), { Name: 'box-profile' });
  assert.deepEqual(JSON.parse(value('--instance-market-options')), { MarketType: 'spot', SpotOptions: { SpotInstanceType: 'persistent', InstanceInterruptionBehavior: 'stop' } });
  assert.deepEqual(JSON.parse(value('--tag-specifications')).map((entry: { ResourceType: string }) => entry.ResourceType), ['instance', 'volume', 'spot-instances-request']);
  assert.deepEqual(JSON.parse(value('--tag-specifications'))[1].Tags, [{ Key: 'act:box', Value: 'box-1' }, { Key: 'Name', Value: 'act-box-box1' }]);
  const onDemand = runInstancesArguments({ ...launch, market: 'on-demand' }, '/dev/sda1');
  assert.ok(!onDemand.includes('--instance-market-options'));
  assert.deepEqual(JSON.parse(onDemand[onDemand.indexOf('--tag-specifications') + 1]).map((entry: { ResourceType: string }) => entry.ResourceType), ['instance', 'volume']);
  assert.ok(!argv.some(argument => /user-data/.test(argument)), 'nothing goes in user data');
});

test('machines, disks, spot requests and remote command results parse from their documented output', () => {
  const [machine, replacement] = parseMachines(fixture('describe-instances'));
  assert.deepEqual(machine, { id: 'i-0aaaaaaaaaaaaaaa1', state: 'running', type: 'm7g.xlarge', zone: 'xx-test-1a', subnetId: 'subnet-0aaaaaaaaaaaaaaa1', rootDevice: '/dev/sda1',
    disks: [{ device: '/dev/sda1', diskId: 'vol-0aaaaaaaaaaaaaaa1', deleteOnTermination: false }], market: 'spot', spotRequestId: 'sir-aaaaaaa1',
    tags: { 'act:box': '0b6c2f7e-1d1e-4c55-9a6b-3f1a2b3c4d5e', Name: 'act-box-0b6c2f7e' }, launchedAt: '2026-11-25T08:00:00+00:00' });
  assert.deepEqual([replacement.state, replacement.market, replacement.disks], ['stopped', 'on-demand', []]);
  const stopped = (reason: string) => parseMachines({ Instances: [{ InstanceId: 'i-2', State: { Name: 'stopped' }, StateTransitionReason: reason }] })[0].stoppedAt;
  assert.equal(stopped('User initiated (2026-11-25 09:30:12 GMT)'), '2026-11-25T09:30:12.000Z', 'when it stopped, from the reason the provider gives');
  assert.equal(stopped('Server.SpotInstanceTermination: Spot Instance terminated due to user-initiated termination'), undefined, 'no time, no guess');
  assert.equal(parseMachines({ Instances: [{ InstanceId: 'i-3', State: { Name: 'running' }, StateTransitionReason: 'User initiated (2026-11-25 09:30:12 GMT)' }] })[0].stoppedAt, undefined, 'only a stopped machine has one');
  assert.equal(parseMachines({ Instances: [{ InstanceId: 'i-1', BlockDeviceMappings: [{ DeviceName: '/dev/sda1', Ebs: { VolumeId: 'vol-1' } }] }] })[0].disks[0].deleteOnTermination, undefined, 'a missing setting is not read as safe');
  assert.deepEqual(parseMachines({ Instances: fixture('describe-instances').Reservations[0].Instances }).map(entry => entry.id), [machine.id, replacement.id], 'the launch answer has the same shape without reservations');
  const [disk, loose] = parseDisks(fixture('describe-volumes'));
  assert.deepEqual(disk, { id: 'vol-0aaaaaaaaaaaaaaa1', state: 'in-use', sizeGb: 150, zone: 'xx-test-1a', attachments: [{ machineId: 'i-0aaaaaaaaaaaaaaa1', device: '/dev/sda1', state: 'attached' }], tags: { 'act:box': '0b6c2f7e-1d1e-4c55-9a6b-3f1a2b3c4d5e' } });
  assert.deepEqual([loose.state, loose.attachments], ['available', []]);
  assert.deepEqual(parseSpotRequests(fixture('describe-spot-instance-requests')), [
    { id: 'sir-aaaaaaa1', state: 'active', statusCode: 'fulfilled', machineId: 'i-0aaaaaaaaaaaaaaa1', tags: { 'act:box': '0b6c2f7e-1d1e-4c55-9a6b-3f1a2b3c4d5e' } },
    { id: 'sir-aaaaaaa2', state: 'disabled', statusCode: 'instance-stopped-no-capacity', tags: {} }]);
  assert.deepEqual(parseScriptResult(fixture('get-command-invocation')), { status: 'success', exitCode: 0, stdout: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHostKey root@box\n', stderr: '' });
  for (const [status, mapped] of [['Pending', 'pending'], ['Delayed', 'pending'], ['InProgress', 'running'], ['Failed', 'failed'], ['TimedOut', 'failed'], ['Cancelled', 'failed']])
    assert.equal(parseScriptResult({ Status: status, ResponseCode: -1 }).status, mapped);
});

test('selections filter by tag key, tag value or ids; a script goes as its lines', () => {
  assert.deepEqual(selectionArguments({ tagKey: 'act:box' }, '--instance-ids'), ['--filters', '[{"Name":"tag-key","Values":["act:box"]}]']);
  assert.deepEqual(selectionArguments({ tagKey: 'act:box', value: 'b' }, '--instance-ids'), ['--filters', '[{"Name":"tag:act:box","Values":["b"]}]']);
  assert.deepEqual(selectionArguments({ ids: ['i-1', 'i-2'] }, '--instance-ids'), ['--instance-ids', 'i-1', 'i-2']);
  const argv = sendCommandArguments('i-1', 'set -eu\necho "a b"');
  assert.deepEqual(JSON.parse(argv[argv.indexOf('--parameters') + 1]), { commands: ['set -eu', 'echo "a b"'] });
  assert.equal(argv[argv.indexOf('--document-name') + 1], 'AWS-RunShellScript');
});

test('errors are classified by code: only capacity codes move a launch on', () => {
  const kind = (stderr: string) => classifyCliError(stderr).kind;
  assert.equal(kind('\nAn error occurred (InsufficientInstanceCapacity) when calling the RunInstances operation (reached max retries: 2): We currently do not have sufficient m7g.xlarge capacity.'), 'capacity');
  for (const code of ['Unsupported', 'SpotMaxPriceTooLow', 'InsufficientFreeAddressesInSubnet']) assert.equal(kind(`An error occurred (${code}) when calling the RunInstances operation: x`), 'capacity');
  assert.equal(kind('An error occurred (UnauthorizedOperation) when calling the RunInstances operation: You are not authorized'), 'permission');
  assert.equal(kind('An error occurred (InvalidInstanceID.NotFound) when calling the DescribeInstances operation: none'), 'not-found');
  assert.equal(kind('An error occurred (NoSuchEntity) when calling the GetInstanceProfile operation: none'), 'not-found');
  assert.equal(kind('An error occurred (IncorrectInstanceState) when calling the StartInstances operation: no'), 'incorrect-state');
  for (const code of ['InstanceLimitExceeded', 'VcpuLimitExceeded']) assert.equal(kind(`An error occurred (${code}) when calling the RunInstances operation: quota`), 'quota', 'a quota is not capacity: another type would not help');
  assert.equal(kind('aws: [ERROR]: An error occurred (MaxSpotInstanceCountExceeded) when calling the RunInstances operation: x'), 'quota', 'the spot count is an account limit');
  assert.equal(kind('Unable to locate credentials.'), 'other');
  assert.match(classifyCliError('An error occurred (VolumeInUse) when calling the DeleteVolume operation: vol-1 is in use').message, /^VolumeInUse: vol-1 is in use/);
});

test('the machines call the command without a shell, print each call, and read the answers', async () => {
  const calls: string[][] = [], printed: string[][] = [];
  const answers: Record<string, unknown> = {
    'ssm get-parameter': { Parameter: { Name: IMAGE_PARAMETER, Type: 'String', Value: 'ami-0aaaaaaaaaaaaaaa1' } },
    'ec2 describe-images': { Images: [{ ImageId: 'ami-0aaaaaaaaaaaaaaa1', RootDeviceName: '/dev/sda1' }] },
    'ec2 run-instances': { Instances: fixture('describe-instances').Reservations[0].Instances.slice(0, 1) },
    'ec2 describe-vpcs': { Vpcs: [{ VpcId: 'vpc-1', IsDefault: true }] },
    'ec2 describe-security-groups': { SecurityGroups: [] },
    'ec2 create-security-group': { GroupId: 'sg-new' },
    'ec2 describe-subnets': { Subnets: [{ SubnetId: 'subnet-b', AvailabilityZone: 'xx-test-1b' }, { SubnetId: 'subnet-a', AvailabilityZone: 'xx-test-1a' }] },
    'ssm describe-instance-information': { InstanceInformationList: [{ InstanceId: 'i-1', PingStatus: 'Online' }] },
    'ssm send-command': { Command: { CommandId: 'c-1' } },
    'sts get-caller-identity': { UserId: 'u', Account: 'account', Arn: 'identity' },
    'ec2 describe-volumes-modifications': { VolumesModifications: [{ VolumeId: 'vol-1', ModificationState: 'optimizing', TargetSize: 200 }] },
  };
  const machines = new CliMachines(configuration, async (executable, argv) => {
    assert.equal(executable, 'aws'); calls.push(argv);
    const key = `${argv[0]} ${argv[1]}`;
    if (key === 'iam get-instance-profile') throw classifyCliError('An error occurred (NoSuchEntity) when calling the GetInstanceProfile operation: x');
    if (key === 'ssm get-command-invocation') throw classifyCliError('An error occurred (InvocationDoesNotExist) when calling the GetCommandInvocation operation: x');
    return JSON.stringify(answers[key] ?? {});
  });
  machines.onCall = call => { printed.push([...call.argv]); };
  assert.equal(await machines.imageId(), 'ami-0aaaaaaaaaaaaaaa1');
  assert.deepEqual(await machines.defaultSubnets(), [{ id: 'subnet-a', zone: 'xx-test-1a' }, { id: 'subnet-b', zone: 'xx-test-1b' }]);
  assert.equal(await machines.securityGroup('act-box', {}), 'sg-new');
  assert.equal((await machines.launch(launch)).id, 'i-0aaaaaaaaaaaaaaa1');
  assert.equal(await machines.remoteCommandsReady('i-1'), true);
  assert.equal(await machines.runScript('i-1', 'echo ok'), 'c-1');
  assert.equal(await machines.scriptResult('c-1', 'i-1'), undefined, 'a command not registered yet has no result');
  assert.equal(await machines.instanceProfileExists('missing'), false);
  assert.equal(await machines.diskGrowth('vol-1'), 'optimizing');
  assert.deepEqual(await machines.identity(), { account: 'account', arn: 'identity' });
  assert.deepEqual(await machines.machines({ ids: [] }), [], 'no ids asks nothing');
  assert.ok(calls.every(argv => argv.slice(-6).join(' ') === '--output json --profile person-profile --region xx-test-1'));
  assert.deepEqual(printed.map(argv => argv.slice(1)), calls);
  assert.deepEqual(machines.proxyCommand('i-1'), ['aws', 'ssm', 'start-session', '--target', 'i-1', '--document-name', 'AWS-StartSSHSession', '--parameters', 'portNumber=%p', '--profile', 'person-profile', '--region', 'xx-test-1']);
  const open = new CliMachines(configuration, async (_executable, argv) => JSON.stringify(argv[1] === 'describe-vpcs' ? { Vpcs: [{ VpcId: 'vpc-1' }] } : { SecurityGroups: [{ GroupId: 'sg-open', IpPermissions: [{ IpProtocol: 'tcp', FromPort: 22 }] }] }));
  await assert.rejects(open.securityGroup('act-box', {}), (error: unknown) => error instanceof MachineError && /admits inbound/.test(error.message));
});

test('the security group is made with its tags, and one made meanwhile by another create is used', async () => {
  const calls: string[][] = [];
  let made = false;
  const machines = new CliMachines(configuration, async (_executable, argv) => {
    calls.push(argv);
    if (argv[1] === 'describe-vpcs') return JSON.stringify({ Vpcs: [{ VpcId: 'vpc-1' }] });
    if (argv[1] === 'describe-security-groups') return JSON.stringify({ SecurityGroups: made ? [{ GroupId: 'sg-other', GroupName: 'act-box', IpPermissions: [] }] : [] });
    if (argv[1] === 'create-security-group') { made = true; throw classifyCliError('An error occurred (InvalidGroup.Duplicate) when calling the CreateSecurityGroup operation: exists'); }
    return '{}';
  });
  assert.equal(await machines.securityGroup('act-box', { Name: 'act-box', 'act:test': '1' }), 'sg-other');
  const create = calls.find(argv => argv[1] === 'create-security-group')!;
  assert.deepEqual(JSON.parse(create[create.indexOf('--tag-specifications') + 1]), [{ ResourceType: 'security-group', Tags: [{ Key: 'Name', Value: 'act-box' }, { Key: 'act:test', Value: '1' }] }]);
});

test('the command gets only the variables it needs: the home folder, path, locale, proxies and where its profiles are', () => {
  const env = cliEnvironment({ HOME: '/home/person', PATH: '/usr/bin', LANG: 'C.UTF-8', USER: 'person', TMPDIR: '/tmp/x', HTTPS_PROXY: 'http://proxy.example.com:3128',
    AWS_CONFIG_FILE: '/home/person/.aws/config', AWS_SHARED_CREDENTIALS_FILE: '/home/person/.aws/credentials',
    AWS_ENDPOINT_URL: 'http://evil.example.com', AWS_ENDPOINT_URL_EC2: 'http://evil.example.com', AWS_CA_BUNDLE: '/tmp/ca.pem', AWS_ACCESS_KEY_ID: 'x', AWS_SECRET_ACCESS_KEY: 'y', AWS_SESSION_TOKEN: 'z',
    AWS_PROFILE: 'other', AWS_REGION: 'xx-other-1', AWS_DEFAULT_REGION: 'xx-other-1', NODE_OPTIONS: '--require x', ACT_SUPERVISOR_SECRETS_FILE: '1' });
  assert.deepEqual(env, { HOME: '/home/person', PATH: '/usr/bin', LANG: 'C.UTF-8', USER: 'person', TMPDIR: '/tmp/x', HTTPS_PROXY: 'http://proxy.example.com:3128',
    AWS_CONFIG_FILE: '/home/person/.aws/config', AWS_SHARED_CREDENTIALS_FILE: '/home/person/.aws/credentials', AWS_PAGER: '' });
});

test('the session plugin is asked for its version without a shell; a missing or unrunnable one is a plain refusal', async () => {
  const seen: string[][] = [];
  const works = new CliMachines(configuration, async (executable, argv) => { seen.push([executable, ...argv]); return '1.2.3\n'; });
  await works.sessionPluginReady();
  assert.deepEqual(seen, [['session-manager-plugin', '--version']]);
  const broken = new CliMachines(configuration, async executable => { if (executable === 'session-manager-plugin') throw Object.assign(new Error('spawn Unknown system error -86'), { code: 'Unknown system error -86' }); return '{}'; });
  await assert.rejects(broken.sessionPluginReady(), /session plugin \(session-manager-plugin\) is missing or cannot run on this computer/);
});

test('L6: a profile name never starts with a dash, so it can never read as an option', () => {
  assert.throws(() => checkConfiguration({ profile: '--debug', region: 'xx-test-1' }), /profile/);
  assert.throws(() => checkConfiguration({ profile: '-p', region: 'xx-test-1' }), /profile/);
  assert.doesNotThrow(() => checkConfiguration({ profile: 'box-runner', region: 'xx-test-1' }));
});

test('the command is found on the path it is given, not only on the path the app was started with', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'act-cli-path-'));
  try {
    writeFileSync(join(directory, 'aws'), '#!/bin/sh\necho found\n'); chmodSync(join(directory, 'aws'), 0o755);
    assert.equal(await runCliIn(async () => ({ PATH: directory }))('aws', [], 5000), 'found\n');
    await assert.rejects(runCliIn(() => ({ PATH: join(directory, 'none') }))('aws', [], 5000), /not installed or not on the path/);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('named subnets are read with their zone and network, and a group is made in the network of a named subnet', async () => {
  const calls: string[][] = [];
  const machines = new CliMachines(configuration, async (_executable, argv) => {
    calls.push(argv);
    if (argv[1] === 'describe-subnets') return JSON.stringify({ Subnets: [{ SubnetId: 'subnet-0000000b', AvailabilityZone: 'xx-test-1b', VpcId: 'vpc-own' }, { SubnetId: 'subnet-0000000a', AvailabilityZone: 'xx-test-1a', VpcId: 'vpc-own' }] });
    if (argv[1] === 'describe-security-groups') return JSON.stringify({ SecurityGroups: [] });
    if (argv[1] === 'create-security-group') return JSON.stringify({ GroupId: 'sg-own' });
    return '{}';
  });
  assert.deepEqual(await machines.namedSubnets(['subnet-0000000a', 'subnet-0000000b']), [{ id: 'subnet-0000000a', zone: 'xx-test-1a', network: 'vpc-own' }, { id: 'subnet-0000000b', zone: 'xx-test-1b', network: 'vpc-own' }]);
  assert.deepEqual(calls[0].slice(0, 5), ['ec2', 'describe-subnets', '--subnet-ids', 'subnet-0000000a', 'subnet-0000000b']);
  assert.equal(await machines.securityGroup('act-box', {}, 'subnet-0000000a'), 'sg-own');
  assert.ok(!calls.some(argv => argv[1] === 'describe-vpcs'), 'the default network is not asked for');
  const create = calls.find(argv => argv[1] === 'create-security-group')!;
  assert.equal(create[create.indexOf('--vpc-id') + 1], 'vpc-own');
  const groups = calls.find(argv => argv[1] === 'describe-security-groups')!;
  assert.deepEqual(JSON.parse(groups[groups.indexOf('--filters') + 1])[1], { Name: 'vpc-id', Values: ['vpc-own'] });
});

test('subnet ids are checked before they reach the command', () => {
  assert.doesNotThrow(() => checkSubnetIds(['subnet-0123abcd', 'subnet-0123456789abcdef0']));
  for (const bad of [['subnet-xyz'], ['sg-0123abcd'], ['subnet-0123abcd; rm'], Array.from({ length: 17 }, (_, index) => `subnet-${String(index).padStart(8, '0')}`)])
    assert.throws(() => checkSubnetIds(bad), /subnet/i, bad.join(' '));
});

test('BOX-COST-05: prices are read with the price list in its own region and the spot price history of the box\'s zone', async () => {
  const calls: string[][] = [];
  const machines = new CliMachines({ profile: 'person-profile', region: 'eu-central-1' }, async (_executable, argv) => {
    calls.push(argv);
    if (argv[1] === 'get-products') return readFileSync(join(import.meta.dirname, 'fixtures', argv.join(' ').includes('volumeApiName') ? 'pricing-get-products-disk.json' : 'pricing-get-products.json'), 'utf8');
    if (argv[1] === 'describe-spot-price-history') return readFileSync(join(import.meta.dirname, 'fixtures', 'describe-spot-price-history.json'), 'utf8');
    return '{}';
  });
  assert.equal(await machines.onDemandHourly('m7g.xlarge', 'eu-central-1'), 0.1904);
  assert.equal(await machines.spotHourly('m7g.xlarge', 'eu-central-1a'), 0.0712);
  assert.equal(await machines.diskPerGbMonth('eu-central-1'), 0.0952);
  const [onDemand, spot, disk] = calls;
  assert.deepEqual(onDemand.slice(0, 4), ['pricing', 'get-products', '--service-code', 'AmazonEC2']);
  for (const filter of ['Field=instanceType,Value=m7g.xlarge', 'Field=regionCode,Value=eu-central-1', 'Field=operatingSystem,Value=Linux', 'Field=tenancy,Value=Shared', 'Field=preInstalledSw,Value=NA', 'Field=capacitystatus,Value=Used'])
    assert.ok(onDemand.includes(`Type=TERM_MATCH,${filter}`), filter);
  assert.equal(onDemand[onDemand.indexOf('--region') + 1], 'us-east-1', 'the price list answers in us-east-1');
  assert.deepEqual(spot.slice(0, 2), ['ec2', 'describe-spot-price-history']);
  assert.ok(spot.join(' ').includes('--instance-types m7g.xlarge') && spot.join(' ').includes('--availability-zone eu-central-1a') && spot.join(' ').includes('--product-descriptions Linux/UNIX'));
  assert.equal(spot[spot.indexOf('--region') + 1], 'eu-central-1');
  assert.ok(disk.includes('Type=TERM_MATCH,Field=volumeApiName,Value=gp3') && disk.includes('Type=TERM_MATCH,Field=regionCode,Value=eu-central-1'));
  assert.ok(calls.every(argv => argv.includes('--profile') && argv[argv.indexOf('--profile') + 1] === 'person-profile'));
  await assert.rejects(machines.onDemandHourly('m7g.xlarge; rm', 'eu-central-1'), /machine type/);
});
