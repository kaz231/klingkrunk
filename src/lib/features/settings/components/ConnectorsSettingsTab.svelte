<script>
  import AtlassianConnectorCard from "./AtlassianConnectorCard.svelte";
  import GithubConnectorCard from "./GithubConnectorCard.svelte";
  import SlackConnectorCard from "./SlackConnectorCard.svelte";

  let {
    open = false,
    connectorStatus = null,
    githubAccounts = [],
    slackAccounts = [],
    onConnectorChange,
    onGithubAccountsChange,
    onSlackAccountsChange,
  } = $props();
</script>

<div class="space-y-4">
  <AtlassianConnectorCard {open} {connectorStatus} {onConnectorChange} />
  <GithubConnectorCard {open} {githubAccounts} {onGithubAccountsChange} />
  <SlackConnectorCard {open} {slackAccounts} {onSlackAccountsChange} />
</div>
