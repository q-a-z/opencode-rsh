//! Window and tab close actions. Closing the final native workspace window quits the app.

use rune::Tx;

use super::OPEN;
use crate::App;

/// What ⌘W does.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum CloseKey {
    Tab(String),
    Window,
    Nothing,
}

/// ⌘W: the tab in front; else, in a window with no tabs while another window is open, the window.
pub fn close_key(current_tab: Option<String>, has_tabs: bool, other_windows: bool) -> CloseKey {
    match current_tab {
        Some(id) => CloseKey::Tab(id),
        None if !has_tabs && other_windows => CloseKey::Window,
        None => CloseKey::Nothing,
    }
}

impl App {
    /// Whether another window of the app is open (a torn-out tab's window still following the
    /// pointer doesn't count).
    pub(crate) fn other_windows(&self) -> bool {
        let id = &rune::Tracked::untracked(&self.window).id;
        OPEN.with(|o| o.borrow().iter().any(|w| w.id != *id && w.life.saved()))
    }

    /// ⌘W and File › Close Tab.
    pub(crate) fn close_tab_key(&mut self, tx: &mut Tx) {
        // The Inbox layout lists sessions in place of tabs, so ⌘W / ⌥⌘W do nothing there (`titlebar.tsx:597-600`, `opencode#66496`).
        if self.tab_layout() == crate::layout_state::TabLayout::Inbox {
            return;
        }
        match close_key(self.current_tab(), !self.tabs.is_empty(), self.other_windows()) {
            CloseKey::Tab(id) => self.close_tab(&id, tx),
            CloseKey::Window => self.close_window(tx),
            CloseKey::Nothing => {}
        }
    }

    pub(crate) fn quit_on_last_window(&self, tx: &mut Tx) -> bool {
        if cfg!(target_arch = "wasm32") || rune::quitting() || self.other_windows() {
            return false;
        }
        crate::background_notice::mark_last_window_close();
        tx.quit();
        true
    }

    /// ⇧⌘W and Close Window.
    pub(crate) fn close_window(&mut self, tx: &mut Tx) {
        if !self.quit_on_last_window(tx) {
            tx.close_window();
        }
    }

    /// ⌥⇧⌘W and File › Close All.
    pub(crate) fn close_all_windows(&mut self, tx: &mut Tx) {
        #[cfg(not(target_arch = "wasm32"))]
        {
            crate::background_notice::mark_last_window_close();
            tx.quit();
        }
        #[cfg(target_arch = "wasm32")]
        {
            let id = self.window.id.clone();
            let others: Vec<_> = OPEN.with(|o| o.borrow().iter().filter(|w| w.id != id && w.life.saved()).map(|w| w.app.clone()).collect());
            for app in others {
                app.close();
            }
            tx.close_window();
        }
    }

    /// Restores a hidden window before acting on a menu item.
    pub(crate) fn reveal(&mut self) -> bool {
        if !std::mem::take(&mut self.window.hidden) {
            return false;
        }
        if crate::plugin_host::services::app_meta::step_visibility(
            self,
            crate::plugin_host::services::app_meta::VisibilityEvent::Hidden(false),
        ) {
            crate::plugin_host::bump();
        }
        if let Some(app) = self.app_handle() {
            app.open();
        }
        crate::plugin_host::aux_windows::show_all(self);
        true
    }

    pub(crate) fn app_handle(&self) -> Option<rune::AppHandle<App>> {
        let id = &self.window.id;
        OPEN.with(|o| o.borrow().iter().find(|w| &w.id == id).map(|w| w.app.clone()))
    }
}
