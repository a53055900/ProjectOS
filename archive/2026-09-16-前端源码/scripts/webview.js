// 工程项目中台 · 系统原生 WebView 窗口 (JXA)
// 用法: osascript -l JavaScript scripts/webview.js "http://127.0.0.1:4173/"
// 无需 Xcode 编译、不依赖 Chrome；若系统不支持则抛错，由调用方回退浏览器。
ObjC.import('Cocoa');
ObjC.import('WebKit');

// ---- WKUIDelegate：让网页里的 <input type=file> 能弹出文件选择框 ----
// WKWebView 默认不实现 runOpenPanel，导致点击"上传"无任何反应，这里补上。
var ProjectOSUIDelegate = ObjC.registerSubclass({
  name: 'ProjectOSUIDelegate',
  superclass: 'NSObject',
  protocols: ['WKUIDelegate'],
  methods: {
    'webView:runOpenPanelWithParameters:initiatedByFrame:completionHandler:': {
      ret: 'void',
      args: ['@', '@', '@', '@'],
      implementation: function (self, cmd, webView, parameters, frame, completionHandler) {
        var panel = $.NSOpenPanel.openPanel;
        panel.setAllowsMultipleSelection(parameters.allowsMultipleSelection());
        panel.setCanChooseDirectories(false);
        panel.setCanCreateDirectories(false);
        panel.setResolvesAliases(true);
        // 仅允许图片类型
        panel.setAllowedFileTypes($.NSArray.arrayWithObject($.NSString.stringWithString('public.image')));
        var result = panel.runModal();
        if (result === $.NSModalResponseOK) {
          completionHandler(panel.URLs);
        } else {
          completionHandler($.NSMutableArray.array);
        }
      },
    },
    // 忽略网页发起的新窗口请求（应用为单窗口 SPA），避免 target=_blank 链接点击无反应
    'webView:createWebViewWithConfiguration:forNavigationAction:windowFeatures:': {
      ret: '@',
      args: ['@', '@', '@', '@'],
      implementation: function (self, cmd, webView, configuration, navigationAction, windowFeatures) {
        return null;
      },
    },
  },
});

function run(argv) {
  var urlStr = (argv && argv[0]) ? argv[0] : 'http://127.0.0.1:4173/';
  var app = $.NSApplication.sharedApplication;
  app.setActivationPolicy($.NSApplicationActivationPolicyRegular);
  var screen = $.NSScreen.mainScreen.frame;
  var w = 1280, h = 800;
  var rect = $.NSMakeRect(($.NSWidth(screen) - w) / 2, ($.NSHeight(screen) - h) / 2, w, h);
  var mask = $.NSTitledWindowMask | $.NSClosableWindowMask | $.NSMiniaturizableWindowMask | $.NSResizableWindowMask;
  var win = $.NSWindow.alloc.initWithContentRectStyleMaskBackingDefer(rect, mask, $.NSBackingStoreBuffered, false);
  win.title = '工程项目中台';
  var config = $.WKWebViewConfiguration.alloc.init;
  var delegate = ProjectOSUIDelegate.alloc.init;
  config.UIDelegate = delegate;
  var webview = $.WKWebView.alloc.initWithFrameConfiguration($.NSMakeRect(0, 0, w, h), config);
  webview.autoresizingMask = $.NSViewWidthSizable | $.NSViewHeightSizable;
  var req = $.NSURLRequest.requestWithURL($.NSURL.URLWithString($(urlStr)));
  webview.loadRequest(req);
  win.contentView.addSubview(webview);
  win.makeKeyAndOrderFront(null);
  app.run();
}
