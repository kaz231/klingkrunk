<script lang="ts">
  import type {
    ConnectorStatus,
    GithubAccountStatus,
    SlackAccountStatus,
  } from "$lib/features/connectors";
  import AtlassianConnectorCard from "./AtlassianConnectorCard.svelte";
  import GithubConnectorCard from "./GithubConnectorCard.svelte";
  import SlackConnectorCard from "./SlackConnectorCard.svelte";

  interface Props {
    open?: boolean;
    connectorStatus?: ConnectorStatus | null;
    githubAccounts?: GithubAccountStatus[];
    slackAccounts?: SlackAccountStatus[];
    onConnectorChange?: ((status: ConnectorStatus) => void) | undefined;
    onGithubAccountsChange?: (() => Promise<unknown> | void) | undefined;
    onSlackAccountsChange?: (() => Promise<unknown> | void) | undefined;
  }

  let {
    open = false,
    connectorStatus = null,
    githubAccounts = [],
    slackAccounts = [],
    onConnectorChange = undefined,
    onGithubAccountsChange = undefined,
    onSlackAccountsChange = undefined,
  }: Props = $props();
</script>

<div class="space-y-4">
  <AtlassianConnectorCard {open} {connectorStatus} {onConnectorChange} />
  <GithubConnectorCard {open} {githubAccounts} {onGithubAccountsChange} />
  <SlackConnectorCard {open} {slackAccounts} {onSlackAccountsChange} />
</div>
