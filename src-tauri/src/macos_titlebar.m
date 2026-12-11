#import <AppKit/AppKit.h>
#import <Foundation/Foundation.h>
#include <math.h>
#include <stdbool.h>

typedef struct {
  double container_y;
  double container_height;
  double button_y;
} SFTitleBarControlLayout;

typedef bool (*SFTitleBarLayoutCallback)(double window_height,
                                         double title_bar_height,
                                         double button_height,
                                         bool fullscreen,
                                         SFTitleBarControlLayout *out_layout);

static void sf_run_on_main(dispatch_block_t block) {
  if ([NSThread isMainThread]) {
    block();
  } else {
    dispatch_async(dispatch_get_main_queue(), block);
  }
}

@interface SFTitleBarObserver : NSObject
@property(nonatomic, weak) NSWindow *window;
@property(nonatomic, assign) double titleBarHeight;
@property(nonatomic, assign) SFTitleBarLayoutCallback layoutCallback;
@property(nonatomic, strong) NSMutableArray<id<NSObject>> *notificationTokens;

- (instancetype)initWithWindow:(NSWindow *)window
                titleBarHeight:(double)titleBarHeight
                layoutCallback:(SFTitleBarLayoutCallback)layoutCallback;
- (void)refreshLayout;
- (void)scheduleRefresh;
@end

@implementation SFTitleBarObserver

- (instancetype)initWithWindow:(NSWindow *)window
                titleBarHeight:(double)titleBarHeight
                layoutCallback:(SFTitleBarLayoutCallback)layoutCallback {
  self = [super init];
  if (self != nil) {
    _window = window;
    _titleBarHeight = titleBarHeight;
    _layoutCallback = layoutCallback;
    _notificationTokens = [NSMutableArray array];
    [self registerObserversForWindow:window];
  }
  return self;
}

- (void)dealloc {
  NSNotificationCenter *center = [NSNotificationCenter defaultCenter];
  for (id<NSObject> token in _notificationTokens) {
    [center removeObserver:token];
  }
  [_notificationTokens removeAllObjects];
}

- (void)registerObserversForWindow:(NSWindow *)window {
  if (window == nil) {
    return;
  }

  NSNotificationCenter *center = [NSNotificationCenter defaultCenter];
  NSArray<NSNotificationName> *names = @[
    NSWindowDidResizeNotification,
    NSWindowDidEndLiveResizeNotification,
    NSWindowDidDeminiaturizeNotification,
    NSWindowDidExitFullScreenNotification,
    NSWindowDidBecomeKeyNotification,
    NSWindowDidResignKeyNotification,
    NSWindowDidBecomeMainNotification,
    NSWindowDidChangeScreenNotification,
    NSWindowDidChangeBackingPropertiesNotification,
  ];

  __weak SFTitleBarObserver *weakSelf = self;
  for (NSNotificationName name in names) {
    id<NSObject> token = [center
        addObserverForName:name
                    object:window
                     queue:[NSOperationQueue mainQueue]
                usingBlock:^(NSNotification * _Nonnull _note) {
                  (void)_note;
                  SFTitleBarObserver *strongSelf = weakSelf;
                  if (strongSelf != nil) {
                    [strongSelf scheduleRefresh];
                  }
                }];
    if (token != nil) {
      [_notificationTokens addObject:token];
    }
  }
}

- (void)refreshLayout {
  NSWindow *window = self.window;
  SFTitleBarLayoutCallback layoutCb = self.layoutCallback;
  if (window == nil || layoutCb == NULL) {
    return;
  }

  bool fullscreen = (window.styleMask & NSWindowStyleMaskFullScreen) != 0;
  NSButton *close = [window standardWindowButton:NSWindowCloseButton];
  NSButton *miniaturize = [window standardWindowButton:NSWindowMiniaturizeButton];
  NSButton *zoom = [window standardWindowButton:NSWindowZoomButton];
  if (close == nil || miniaturize == nil || zoom == nil) {
    return;
  }

  NSView *titlebarView = close.superview;
  NSView *containerView = titlebarView != nil ? titlebarView.superview : nil;
  if (titlebarView == nil || containerView == nil) {
    return;
  }

  NSSize hostSize = containerView.superview != nil
                        ? containerView.superview.bounds.size
                        : window.frame.size;
  double windowHeight = hostSize.height;
  SFTitleBarControlLayout baseLayout = {0};
  if (!layoutCb(windowHeight, self.titleBarHeight, close.frame.size.height,
                fullscreen, &baseLayout)) {
    return;
  }

  double windowWidth = hostSize.width;
  NSRect containerFrame = containerView.frame;
  if (fabs(containerFrame.origin.x) > 0.01 ||
      fabs(containerFrame.origin.y - baseLayout.container_y) > 0.01 ||
      fabs(containerFrame.size.width - windowWidth) > 0.01 ||
      fabs(containerFrame.size.height - baseLayout.container_height) > 0.01) {
    containerFrame.origin.x = 0.0;
    containerFrame.origin.y = baseLayout.container_y;
    containerFrame.size.width = windowWidth;
    containerFrame.size.height = baseLayout.container_height;
    containerView.frame = containerFrame;
  }

  NSRect expectedTitlebarFrame =
      NSMakeRect(0.0, 0.0, windowWidth, baseLayout.container_height);
  if (fabs(titlebarView.frame.origin.x) > 0.01 ||
      fabs(titlebarView.frame.origin.y) > 0.01 ||
      fabs(titlebarView.frame.size.width - expectedTitlebarFrame.size.width) > 0.01 ||
      fabs(titlebarView.frame.size.height - expectedTitlebarFrame.size.height) > 0.01) {
    titlebarView.frame = expectedTitlebarFrame;
  }

  NSArray<NSButton *> *buttons = @[ close, miniaturize, zoom ];
  for (NSButton *button in buttons) {
    NSRect frame = button.frame;
    SFTitleBarControlLayout buttonLayout = {0};
    if (layoutCb(windowHeight, self.titleBarHeight, frame.size.height,
                 fullscreen, &buttonLayout) &&
        fabs(frame.origin.y - buttonLayout.button_y) > 0.01) {
      frame.origin.y = buttonLayout.button_y;
      [button setFrameOrigin:frame.origin];
    }
  }
}

- (void)scheduleRefresh {
  [self refreshLayout];
  __weak SFTitleBarObserver *weakSelf = self;
  dispatch_async(dispatch_get_main_queue(), ^{
    SFTitleBarObserver *strongSelf = weakSelf;
    if (strongSelf != nil) {
      [strongSelf refreshLayout];
    }
  });
}

@end

static NSMapTable<NSWindow *, SFTitleBarObserver *> *g_windowObservers = nil;

void sf_macos_titlebar_attach(void *ns_window_ptr,
                              double title_bar_height,
                              SFTitleBarLayoutCallback layout_cb) {
  if (ns_window_ptr == NULL || layout_cb == NULL) {
    return;
  }
  NSWindow *window = (__bridge NSWindow *)ns_window_ptr;
  sf_run_on_main(^{
    if (g_windowObservers == nil) {
      g_windowObservers = [NSMapTable weakToStrongObjectsMapTable];
    }
    SFTitleBarObserver *observer = [g_windowObservers objectForKey:window];
    if (observer != nil) {
      observer.titleBarHeight = title_bar_height;
      observer.layoutCallback = layout_cb;
      [observer scheduleRefresh];
      return;
    }
    observer = [[SFTitleBarObserver alloc] initWithWindow:window
                                           titleBarHeight:title_bar_height
                                           layoutCallback:layout_cb];
    [g_windowObservers setObject:observer forKey:window];
    [observer scheduleRefresh];
  });
}

void sf_macos_titlebar_refresh(void *ns_window_ptr) {
  if (ns_window_ptr == NULL) {
    return;
  }
  NSWindow *window = (__bridge NSWindow *)ns_window_ptr;
  sf_run_on_main(^{
    if (g_windowObservers == nil) {
      return;
    }
    SFTitleBarObserver *observer = [g_windowObservers objectForKey:window];
    if (observer != nil) {
      [observer scheduleRefresh];
    }
  });
}
