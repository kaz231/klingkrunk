use klingkrunk_mcp_server::config::{CliAction, ServerConfig, help_text, parse_cli_args};
use klingkrunk_mcp_server::ipc_client::LocalIpcClient;
use klingkrunk_mcp_server::server::McpServer;
use std::process::ExitCode;
use std::sync::Arc;
use tokio::io::BufReader;

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().collect();
    match parse_cli_args(&args) {
        Ok(CliAction::Help) => {
            println!("{}", help_text());
            ExitCode::SUCCESS
        }
        Ok(CliAction::Version) => {
            println!("klingkrunk-mcp {}", env!("CARGO_PKG_VERSION"));
            ExitCode::SUCCESS
        }
        Ok(CliAction::Run(cfg)) => run_server(cfg),
        Err(err) => {
            eprintln!("klingkrunk-mcp: {err}");
            ExitCode::from(2)
        }
    }
}

fn run_server(cfg: ServerConfig) -> ExitCode {
    let runtime = match tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
    {
        Ok(rt) => rt,
        Err(err) => {
            eprintln!("klingkrunk-mcp: failed to initialize async runtime: {err}");
            return ExitCode::from(1);
        }
    };

    let ipc_client = Arc::new(LocalIpcClient::new(cfg.data_dir));
    let mut server = McpServer::new(ipc_client);

    runtime.block_on(async move {
        let mut stdin = BufReader::new(tokio::io::stdin());
        let mut stdout = tokio::io::stdout();
        if let Err(err) = server.serve_stdio(&mut stdin, &mut stdout).await {
            eprintln!("klingkrunk-mcp: stdio transport error: {err}");
            return ExitCode::from(1);
        }
        ExitCode::SUCCESS
    })
}
