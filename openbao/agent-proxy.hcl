# Bot が Transit の署名に使う Agent（api_proxy のみ。vault ブロックは、entrypoint.sh が前に付ける）。
# Bot は、http://127.0.0.1:8200 に、トークンなしで、/v1/transit/sign/jyrac-weather-ws を呼ぶ。
# Agent が、自動で、トークンを付けて OpenBao に転送する（トークンの権限は、OpenBao のポリシー jyrac-weather で、KV の読み取りと、この 2 つの署名だけ）。
# 注意: api_proxy はパスを絞らないので、ここ経由でトークンの権限すべてが使える。制限は OpenBao のポリシーで行う。
auto_auth {
  method {
    type = "token_file"
    config = {
      token_file_path = "/tmp/vault-token"
    }
  }
}

api_proxy {
  use_auto_auth_token = "force"
}

listener "tcp" {
  address     = "127.0.0.1:8200"
  tls_disable = true
}
